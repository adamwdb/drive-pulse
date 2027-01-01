import json
import os
import os.path
import select
import threading
import time
import webbrowser
import wsgiref.simple_server
from google.auth.exceptions import RefreshError
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import (
    InstalledAppFlow,
    WSGITimeoutError,
    _RedirectWSGIApp,
    _WSGIRequestHandler,
)
from googleapiclient.discovery import build

SCOPES = ['https://www.googleapis.com/auth/drive.metadata.readonly']
OAUTH_TIMEOUT_SECONDS = 90

_oauth_state_lock = threading.Lock()
_active_oauth_cancel: threading.Event | None = None


class DriveAuthError(RuntimeError):
    """Raised when Google OAuth credentials are invalid, missing, or cancelled."""


class DriveAuthCancelledError(DriveAuthError):
    """Raised when a pending Google OAuth browser flow is superseded/cancelled."""


def is_oauth_in_progress() -> bool:
    with _oauth_state_lock:
        return _active_oauth_cancel is not None


def cancel_pending_oauth() -> bool:
    """Signals any waiting local OAuth callback server to exit immediately."""
    with _oauth_state_lock:
        if _active_oauth_cancel is not None:
            _active_oauth_cancel.set()
            return True
        return False


def _validate_credentials_file(path: str = 'credentials.json') -> str:
    if not os.path.exists(path):
        raise DriveAuthError(
            "credentials.json not found in the project root. "
            "Download a 'Desktop app' OAuth client JSON from Google Cloud Console."
        )
    try:
        with open(path, 'r', encoding='utf-8') as f:
            data = json.load(f)
    except Exception as exc:
        raise DriveAuthError(f"credentials.json is not valid JSON: {exc}") from exc

    if not isinstance(data, dict):
        raise DriveAuthError("credentials.json must contain a JSON object.")
    if 'web' in data and 'installed' not in data:
        raise DriveAuthError(
            "credentials.json is a 'Web application' OAuth client. "
            "Create a 'Desktop app' OAuth client in Google Cloud Console and replace credentials.json."
        )
    if 'installed' not in data:
        raise DriveAuthError(
            "Invalid credentials.json: expected a 'Desktop app' ('installed') OAuth client."
        )
    return data['installed'].get('client_id', '')


def _safe_remove(path: str) -> None:
    try:
        if os.path.exists(path):
            os.remove(path)
    except OSError:
        pass


def _run_cancelable_local_server(
    flow: InstalledAppFlow,
    timeout_seconds: int = OAUTH_TIMEOUT_SECONDS,
) -> Credentials:
    """Runs the loopback OAuth server with polling so it can be cancelled immediately."""
    global _active_oauth_cancel

    cancel_event = threading.Event()
    with _oauth_state_lock:
        _active_oauth_cancel = cancel_event

    wsgi_app = _RedirectWSGIApp(
        "The authentication flow has completed. You may close this window."
    )
    wsgiref.simple_server.WSGIServer.allow_reuse_address = False
    local_server = wsgiref.simple_server.make_server(
        'localhost', 0, wsgi_app, handler_class=_WSGIRequestHandler
    )

    try:
        flow.redirect_uri = f"http://localhost:{local_server.server_port}/"
        auth_url, _ = flow.authorization_url()
        webbrowser.open(auth_url, new=1, autoraise=True)

        deadline = time.monotonic() + timeout_seconds
        while not cancel_event.is_set():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise WSGITimeoutError(
                    "Timed out waiting for response from authorization server"
                )
            ready, _, _ = select.select([local_server], [], [], min(0.5, remaining))
            if ready:
                local_server.handle_request()
                break

        if cancel_event.is_set():
            raise DriveAuthCancelledError("Previous Google sign-in attempt was cancelled.")

        if not getattr(wsgi_app, 'last_request_uri', None):
            raise WSGITimeoutError(
                "Timed out waiting for response from authorization server"
            )

        authorization_response = wsgi_app.last_request_uri.replace("http", "https", 1)
        flow.fetch_token(authorization_response=authorization_response)
        return flow.credentials
    finally:
        local_server.server_close()
        with _oauth_state_lock:
            if _active_oauth_cancel is cancel_event:
                _active_oauth_cancel = None


def get_drive_service():
    creds = None
    expected_client_id = None

    if os.path.exists('credentials.json'):
        expected_client_id = _validate_credentials_file('credentials.json')

    if os.path.exists('token.json'):
        try:
            with open('token.json', 'r', encoding='utf-8') as f:
                token_data = json.load(f)
            token_client_id = token_data.get('client_id')
            if expected_client_id and token_client_id and token_client_id != expected_client_id:
                _safe_remove('token.json')
            else:
                creds = Credentials.from_authorized_user_info(token_data, SCOPES)
        except Exception:
            _safe_remove('token.json')
            creds = None

    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            try:
                creds.refresh(Request())
            except RefreshError as exc:
                if 'deleted_client' in str(exc):
                    _safe_remove('token.json')
                    raise DriveAuthError(
                        "Your Google OAuth client was deleted in GCP. "
                        "Create a new 'Desktop app' OAuth client and replace credentials.json."
                    ) from exc
                # Expired or revoked token (e.g. 7-day Testing mode) — clear and re-authenticate
                _safe_remove('token.json')
                creds = None

        if not creds or not creds.valid:
            _validate_credentials_file('credentials.json')
            flow = InstalledAppFlow.from_client_secrets_file('credentials.json', SCOPES)
            try:
                creds = _run_cancelable_local_server(flow, timeout_seconds=OAUTH_TIMEOUT_SECONDS)
            except DriveAuthCancelledError:
                raise
            except WSGITimeoutError as exc:
                raise DriveAuthError(
                    f"Google sign-in timed out after {OAUTH_TIMEOUT_SECONDS}s (or the window was closed). "
                    "Click Sync to try again."
                ) from exc
            except Exception as exc:
                raise DriveAuthError(f"Google sign-in failed: {exc}") from exc

        with open('token.json', 'w', encoding='utf-8') as token:
            token.write(creds.to_json())

    return build('drive', 'v3', credentials=creds)
