"""Browser-bound OpenID Connect sign-in for Wingmate accounts."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import threading
import time
from dataclasses import dataclass
from functools import lru_cache
from typing import Any
from urllib.error import URLError
from urllib.parse import quote_plus, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .config import Settings


class SignInError(ValueError):
    """An identity or sign-in attempt could not be verified."""


@dataclass(frozen=True)
class Provider:
    key: str
    name: str
    issuer: str
    authorization_url: str
    token_url: str
    jwks_url: str
    client_id: str
    client_secret: str


@dataclass(frozen=True)
class Identity:
    provider: str
    issuer: str
    client_id: str
    subject: str
    email: str


@dataclass(frozen=True)
class Attempt:
    provider: Provider
    state: str
    verifier: str
    nonce: str
    callback: str
    expires: float
    link_user_id: str = ""


class _NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_TOKEN_OPENER = build_opener(_NoRedirects())


@lru_cache(maxsize=2)
def _keys(url: str):
    import jwt

    return jwt.PyJWKClient(url, timeout=5)


def _signed_claims(token: str, provider: Provider, nonce: str) -> dict[str, Any]:
    try:
        import jwt
    except ImportError as exc:
        raise SignInError("Sign-in dependencies are unavailable.") from exc

    issuers = [provider.issuer, "accounts.google.com"] if provider.key == "google" else provider.issuer
    try:
        signing_key = _keys(provider.jwks_url).get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token, signing_key.key, algorithms=["RS256"], issuer=issuers,
            audience=provider.client_id, leeway=30,
            options={"require": ["exp", "iat", "iss", "sub", "aud", "nonce"]},
        )
    except (jwt.PyJWTError, ValueError, URLError) as exc:
        raise SignInError("The provider’s identity token could not be verified.") from exc
    audiences = claims["aud"]
    if (isinstance(audiences, list) and len(audiences) > 1) or "azp" in claims:
        if claims.get("azp") != provider.client_id:
            raise SignInError("The sign-in response was issued for a different app.")
    returned_nonce = claims.get("nonce")
    if not isinstance(returned_nonce, str) or not hmac.compare_digest(returned_nonce, nonce):
        raise SignInError("The sign-in response did not match this attempt.")
    return claims


class SocialSignIn:
    """Keep short-lived OAuth attempts and verified onboarding state on the server."""

    attempt_lifetime = 600

    def __init__(self, settings: Settings) -> None:
        parsed = urlsplit(settings.public_base_url)
        loopback = parsed.hostname in {"localhost", "127.0.0.1", "::1"}
        self.origin = settings.public_base_url if (
            parsed.hostname and not (parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment)
            and (parsed.scheme == "https" or (parsed.scheme == "http" and loopback))
        ) else ""
        self.secure = parsed.scheme == "https"
        self.providers: dict[str, Provider] = {}
        if self.origin and settings.google_client_id and settings.google_client_secret:
            self.providers["google"] = Provider(
                "google", "Google", "https://accounts.google.com",
                "https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token",
                "https://www.googleapis.com/oauth2/v3/certs", settings.google_client_id, settings.google_client_secret,
            )
        if self.origin and settings.chatgpt_client_id:
            self.providers["chatgpt"] = Provider(
                "chatgpt", "ChatGPT", "https://auth.openai.com",
                "https://auth.openai.com/api/accounts/authorize", "https://auth.openai.com/api/accounts/oauth/token",
                "https://auth.openai.com/.well-known/jwks.json", settings.chatgpt_client_id, settings.chatgpt_client_secret,
            )
        self._attempts: dict[str, Attempt] = {}
        self._pending: dict[str, tuple[Identity, float]] = {}
        self._lock = threading.Lock()

    def begin(self, key: str, *, link_user_id: str = "") -> tuple[str, str]:
        provider = self.providers.get(key)
        if not provider:
            raise SignInError("This sign-in provider is unavailable.")
        browser_key = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode("ascii").rstrip("=")
        now = time.monotonic()
        attempt = Attempt(
            provider, secrets.token_urlsafe(32), verifier, secrets.token_urlsafe(32),
            f"{self.origin}/api/auth/social/{key}/callback", now + self.attempt_lifetime,
            link_user_id,
        )
        with self._lock:
            self._attempts = {key: value for key, value in self._attempts.items() if value.expires > now}
            self._attempts[browser_key] = attempt
        query = urlencode({
            "client_id": provider.client_id, "redirect_uri": attempt.callback,
            "response_type": "code", "scope": "openid profile email",
            "state": attempt.state, "nonce": attempt.nonce,
            "code_challenge": challenge, "code_challenge_method": "S256",
        })
        return f"{provider.authorization_url}?{query}", browser_key

    def take_attempt(self, provider_key: str, browser_key: str, state: str) -> Attempt:
        with self._lock:
            attempt = self._attempts.get(browser_key)
            if (
                not attempt or attempt.provider.key != provider_key
                or attempt.expires <= time.monotonic() or not state.isascii()
                or not hmac.compare_digest(attempt.state, state)
            ):
                raise SignInError("This sign-in has expired or could not be matched.")
            del self._attempts[browser_key]
        return attempt

    def exchange(self, attempt: Attempt, code: str) -> Identity:
        if not code:
            raise SignInError("The provider did not return a sign-in code.")
        provider = attempt.provider
        fields = {
            "client_id": provider.client_id, "code": code, "code_verifier": attempt.verifier,
            "grant_type": "authorization_code", "redirect_uri": attempt.callback,
        }
        headers = {"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"}
        if provider.client_secret:
            if provider.key == "chatgpt":
                basic = quote_plus(provider.client_id) + ":" + quote_plus(provider.client_secret)
                headers["Authorization"] = "Basic " + base64.b64encode(basic.encode()).decode()
            else:
                fields["client_secret"] = provider.client_secret
        req = Request(provider.token_url, data=urlencode(fields).encode(), headers=headers, method="POST")
        try:
            with _TOKEN_OPENER.open(req, timeout=8) as response:
                result = json.loads(response.read(65536))
        except (ValueError, URLError, TimeoutError) as exc:
            raise SignInError("The provider could not complete sign-in.") from exc
        token = result.get("id_token") if isinstance(result, dict) else None
        if not isinstance(token, str) or not token:
            raise SignInError("The provider did not return a verified identity.")
        claims = _signed_claims(token, provider, attempt.nonce)
        email, subject = claims.get("email"), claims.get("sub")
        if not isinstance(subject, str) or not subject or len(subject) > 255:
            raise SignInError("The provider did not confirm an account identity.")
        if not isinstance(email, str) or not email.strip() or claims.get("email_verified") is not True:
            raise SignInError("A verified email address is required.")
        return Identity(provider.key, provider.issuer, provider.client_id, subject, email.strip().lower())

    def prepare_new_account(self, identity: Identity) -> str:
        now = time.monotonic()
        key = secrets.token_urlsafe(32)
        with self._lock:
            self._pending = {key: value for key, value in self._pending.items() if value[1] > now}
            self._pending[key] = (identity, now + self.attempt_lifetime)
        return key

    def pending_account(self, key: str, *, consume: bool = False) -> Identity | None:
        with self._lock:
            record = self._pending.get(key)
            if not record:
                return None
            if record[1] <= time.monotonic():
                del self._pending[key]
                return None
            if consume:
                del self._pending[key]
            return record[0]
