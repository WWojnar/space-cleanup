# Space Cleanup

An unofficial, personal-use Tampermonkey userscript for browsing and removing your own files in ChatGPT Space.

**Current version: 0.6.0** · Best-effort maintenance · No browser extension or separate backend

Space Cleanup was built to make a one-off cleanup of a large personal research archive practical. It presents a searchable, paginated list of files, with optional image thumbnails and a folder/project filter.

## Before you use it

> This is a destructive file-management tool, not a backup or recovery tool. Use it only on your own files and review every selection before confirming. Back up anything important first.

It uses undocumented first-party web endpoints, which may change without notice. It is not affiliated with, endorsed by, or supported by OpenAI. Review the applicable service terms before use; personal use does not by itself establish permission for automated access. Do not use the script to circumvent access restrictions or rate limits. The delays are conservative defaults, not a published service quota or a guarantee of acceptance.

The script only requests the same file-removal operation as Space's file interface. It does not intentionally delete folders, chats, projects, shared files that you do not own, or empty Trash. The interface refers to the operation as moving to Trash, but recovery and retention depend on the service; do not assume recovery is possible.

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) in a supported browser.
2. Open [space-cleanup.user.js](space-cleanup.user.js) in this repository and review the source.
3. Create a new script in Tampermonkey, replace the template with the complete contents of the file, and save it.
4. Open your own ChatGPT account and navigate to Space. The **Cleanup OFF** button appears in the lower-right corner.
5. Turn it on to begin a metadata scan. Alternatively, use **Scan / refresh** to rebuild the index.

No API keys need to be created or entered. The script runs locally in the active, authenticated browser session.

## Usage

- Wait until the scan completes. An interrupted or failed scan leaves its partial results read-only.
- Search a filename or choose a file extension or folder/project. Image previews are optional and loaded lazily, one request at a time.
- Tick individual files or use **Select matches**. Selections persist across search filters within the current page; check **Selected only** before proceeding.
- Choose a batch size of 1, 5, 10 or 25 and a wait of 10, 20 or 30 seconds. Start with one expendable file if you are testing a new environment.
- Click **Move selected to Trash**, review the selected count, and type the displayed confirmation phrase.
- **STOP** prevents subsequent batches after the active request settles. If a batch response is uncertain, perform a fresh scan before attempting anything else.

The default batch size is 25 with a minimum 10-second delay between batches. Batches run sequentially. The engine checks per-file results and stops on failures or unexpected responses; it does not automatically retry. If the service responds with a rate limit, the script records a cooldown (at least two minutes, respecting a longer Retry-After value). Wait and reassess before manually resuming.

## What it scans

Version 0.6 adds recursive folder discovery and scanning to the default file listing. A separate Sheets metadata pass cross-checks coverage, and a final folder pass can discover directories that appeared only in that view. Records are deduplicated by library file ID. Conflicting metadata is protected from selection.

This is not a guaranteed complete account inventory. Some items may not be exposed by these views, and internal service changes, synchronization delays, access permissions or pagination errors may affect results.

## Privacy and storage

- Filenames, IDs, folder names, selections and thumbnail data are held in page memory. Reloading or rescanning clears the index and selections; switching the overlay off stops work but may retain the in-memory index until reload.
- The script uses the current authenticated session for same-origin requests. It does not log or persist the session token, ask you to paste a token, export inventory files, upload file contents to another service, or include analytics or third-party dependencies.
- Optional thumbnails are requested from allowlisted same-origin paths. Preview object URLs are revoked when no longer needed.
- The only explicit persistent userscript value is the rate-limit cooldown timestamp.

## Testing

The author tested v0.6 in Firefox with Tampermonkey: a scan found 1,298 files across two project folders, including previously missed CSV files. The Sheets cross-check added zero new records after the recursive scan. A controlled file removal inside a test project also succeeded. Local simulated responses were used to check deduplication, separate category coverage, and failure handling. The code passed a JavaScript syntax check.

This is a limited personal test, not a broad compatibility or safety certification. Other browsers and future UI versions are unverified.

## Credits and status

- [WWojnar](https://github.com/WWojnar): concept, real-world investigation, iterative testing and project owner.
- ChatGPT: AI-assisted development, debugging, implementation and documentation.
- [John Vouros / ChatGPT-bulk-delete-chats](https://github.com/johnvouros/ChatGPT-bulk-delete-chats): reference and inspiration for personal browser-side bulk-management patterns. Space Cleanup is a separate userscript; its file-removal request was investigated from the native Space interface. See [third-party notice](THIRD_PARTY_NOTICES.md).

The goal was to solve a specific cleanup problem, not to create a long-term product. Issues are welcome, but there is no promise of updates, compatibility, support or response times. If native Space file management improves or the underlying interfaces become incompatible, this repository may be archived.

See [CHANGELOG.md](CHANGELOG.md) for development history and [LICENSE](LICENSE) for the personal, non-commercial source-available terms.
