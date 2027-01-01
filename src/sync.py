import anyio
import logging
from datetime import datetime, timezone
from sqlalchemy import delete, select
from .database import AsyncSessionLocal, init_db
from .models import FileMetadata, User
from .drive_client import get_drive_service

# Setup logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


async def sync_drive(user_only: bool = False):
    """
    Syncs file metadata and user info from Google Drive.
    If user_only is True, skips file metadata to save API requests.
    """
    logger.info(f"Starting sync_drive (user_only={user_only})...")
    try:
        await init_db()
        service = await anyio.to_thread.run_sync(get_drive_service)

        # 0. Fetch User Info (Quick - 1 request)
        about = await anyio.to_thread.run_sync(
            lambda: service.about().get(fields="user(emailAddress)").execute()
        )
        my_email = about.get('user', {}).get('emailAddress')
        logger.info(f"Authenticated as: {my_email}")

        async with AsyncSessionLocal() as session:
            if my_email:
                existing_user = await session.get(User, my_email)
                if existing_user:
                    existing_user.is_primary = 1
                else:
                    session.add(User(email=my_email, is_primary=1))
                await session.commit()

        if user_only:
            logger.info("User info updated. Skipping file metadata sync.")
            return None

    except Exception as e:
        logger.error(f"Error initializing sync: {e}")
        raise

    # 1. Fetch true My Drive root folder ID and build a map of all visible folders
    root_meta = await anyio.to_thread.run_sync(
        lambda: service.files().get(fileId="root", fields="id").execute()
    )
    root_folder_id = root_meta.get("id")

    folders = {}
    page_token = None

    logger.info("Fetching folders...")
    try:
        while True:
            response = await anyio.to_thread.run_sync(
                lambda: service.files().list(
                    q="mimeType = 'application/vnd.google-apps.folder' and trashed = false",
                    fields="nextPageToken, files(id, name, parents)",
                    pageSize=1000,
                    pageToken=page_token
                ).execute()
            )

            for f in response.get('files', []):
                folders[f['id']] = {
                    'name': f['name'],
                    'parent': f.get('parents', [None])[0] if f.get('parents') else None
                }

            page_token = response.get('nextPageToken')
            if not page_token:
                break
        logger.info(f"Fetched {len(folders)} folders.")
    except Exception as e:
        logger.error(f"Error fetching folders: {e}")
        raise

    def resolve_path(folder_id):
        """Recursively builds the path string for a folder ID."""
        if not folder_id or folder_id not in folders:
            return ""
        path = folders[folder_id]['name']
        parent_id = folders[folder_id]['parent']
        if parent_id and parent_id in folders:
            parent_path = resolve_path(parent_id)
            if parent_path:
                return f"{parent_path}/{path}"
        return path

    # 2. Pre-load existing acknowledged IDs in one fast query
    async with AsyncSessionLocal() as session:
        ack_res = await session.execute(
            select(FileMetadata.id).where(FileMetadata.is_acknowledged.is_(True))
        )
        acknowledged_ids = {row[0] for row in ack_res.all()}

    # 3. Iterate through all files page-by-page, committing each page in a short transaction
    logger.info("Fetching all files metadata...")
    seen_ids = set()
    files_count = 0
    try:
        page_token = None
        while True:
            response = await anyio.to_thread.run_sync(
                lambda: service.files().list(
                    q="trashed = false",
                    fields="nextPageToken, files(id, name, mimeType, size, owners, permissions, parents, modifiedTime)",
                    pageSize=1000,
                    pageToken=page_token
                ).execute()
            )

            page_files = response.get('files', [])
            if page_files:
                async with AsyncSessionLocal() as session:
                    for f in page_files:
                        files_count += 1
                        file_id = f['id']
                        seen_ids.add(file_id)

                        owners = f.get('owners', [])
                        owner_email = owners[0].get('emailAddress') if owners else None
                        primary_domain = owner_email.split('@')[-1] if owner_email else None

                        sharing_level = "Private"
                        public_role = None
                        external_shares = []
                        permissions = f.get('permissions', [])

                        for p in permissions:
                            ptype = p.get('type')
                            email = p.get('emailAddress')
                            role = p.get('role')
                            if ptype == 'anyone':
                                sharing_level = "Public"
                                public_role = role
                            elif ptype == 'domain':
                                if sharing_level != "Public":
                                    sharing_level = "Domain"
                            elif ptype in ('user', 'group'):
                                if role == 'owner':
                                    continue
                                if sharing_level not in ("Public", "Domain"):
                                    sharing_level = "Specific People"
                                if email and primary_domain and not email.endswith(f"@{primary_domain}"):
                                    external_shares.append(email)

                        parents = f.get('parents', [])
                        if not parents:
                            folder_path = "UNORGANIZED"
                        elif root_folder_id and parents[0] == root_folder_id:
                            folder_path = ""
                        else:
                            resolved = resolve_path(parents[0])
                            folder_path = resolved if resolved else "OUTSIDE_MY_DRIVE"

                        modified_at = None
                        if f.get('modifiedTime'):
                            modified_at = datetime.fromisoformat(f['modifiedTime'].replace('Z', '+00:00'))

                        file_record = FileMetadata(
                            id=file_id,
                            name=f['name'],
                            mime_type=f['mimeType'],
                            size_bytes=int(f.get('size', 0)),
                            owner_email=owner_email,
                            sharing_level=sharing_level,
                            public_role=public_role,
                            folder_path=folder_path,
                            modified_at=modified_at,
                            external_shares=external_shares,
                            is_acknowledged=file_id in acknowledged_ids
                        )
                        await session.merge(file_record)
                    await session.commit()

            page_token = response.get('nextPageToken')
            if not page_token:
                break

        logger.info(f"Synced {files_count} files to local database.")

        # 4. Cleanup deleted files & record last_synced_at in a short transaction
        logger.info("Cleaning up deleted files...")
        async with AsyncSessionLocal() as session:
            db_res = await session.execute(select(FileMetadata.id))
            db_ids = {row[0] for row in db_res.all()}

            ids_to_delete = db_ids - seen_ids
            if ids_to_delete:
                logger.info(f"Removing {len(ids_to_delete)} ghost files from local database...")
                ids_to_delete_list = list(ids_to_delete)
                batch_size = 500
                for i in range(0, len(ids_to_delete_list), batch_size):
                    batch = ids_to_delete_list[i:i + batch_size]
                    del_stmt = delete(FileMetadata).where(FileMetadata.id.in_(batch))
                    await session.execute(del_stmt)

            synced_at = datetime.now(timezone.utc).replace(tzinfo=None)
            if my_email:
                user_record = await session.get(User, my_email)
                if user_record:
                    user_record.last_synced_at = synced_at
                else:
                    session.add(User(email=my_email, is_primary=1, last_synced_at=synced_at))
            await session.commit()

        logger.info("Sync completed successfully.")
        return synced_at
    except Exception as e:
        logger.error(f"Error during file sync: {e}")
        raise


if __name__ == "__main__":
    import asyncio
    asyncio.run(sync_drive())
