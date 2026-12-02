# ParsiWord MCP service

Run this single-owner service separately from GitHub Pages with Node 24 and a persistent private volume. Install with `npm ci` in this directory. The process listens on loopback by default. Route HTTPS traffic from a reverse proxy to the local port without logging request bodies or authorization headers. Treat the SQLite volume and its backups as private document storage.

| Environment variable | Value |
| --- | --- |
| `PARSIWORD_MCP_URL` | Public HTTPS URL ending in `/mcp`. Configure this exact string as the OAuth access-token audience. |
| `PARSIWORD_OAUTH_ISSUER` | HTTPS authorization server that publishes metadata and supports the intended clients. |
| `PARSIWORD_INTROSPECTION_URL` | Its HTTPS RFC 7662 endpoint. |
| `PARSIWORD_INTROSPECTION_CLIENT`, `PARSIWORD_INTROSPECTION_SECRET` | Confidential credentials for introspection. |
| `PARSIWORD_OAUTH_SUBJECT` | Allowed account's stable `sub` reported by introspection. |
| `PARSIWORD_DEVICE_TOKEN` | Independent random bearer token of at least 32 characters. |
| `PARSIWORD_ALLOWED_ORIGINS` | Comma-separated exact origins of your ParsiWord clients, such as the origin of a Pages deployment. Include the exact native WebView origin shown by its platform when enabling a native client. |
| `PARSIWORD_STORAGE_KEY` | Base64-encoded 32-byte secret for AES-GCM document and proposal storage. Generate with `openssl rand -base64 32`. Preserve it separately from the volume. |
| `PARSIWORD_DATABASE` | Absolute SQLite path on the private volume, defaults to `private.sqlite` in the working directory. |
| `PORT`, `PARSIWORD_BIND` | Local listener. Defaults are 8787 and 127.0.0.1. |

Run `npm test` for a local protocol test with a temporary HTTPS introspection server. It uses OpenSSL and does not send documents to any chat provider. Start the service with `node server.mjs`. Configure PKCE, OAuth discovery, client registration and redirect URIs at the authorization provider according to the ChatGPT and Claude client documentation. Grant `documents.read` to read. Grant `proposals.write` in addition to expose the proposal tool for an account and connector that support writing. Introspection must return the owner subject, active status, audience and granted scopes. Configure one service/database per owner.

In ParsiWord, open **Connect ChatGPT and Claude**, enter the public endpoint and device token, choose a source selection or the entire document, and review the exact text before sharing. The current dialog keeps the device token and local share association in memory. Snapshots automatically expire after 24 hours and can be revoked from the same dialog. Refresh proposals from the dialog, inspect the replacement, then apply or reject. The editor applies only to the same open document. A whole-document proposal requires the exact source snapshot. A partial selection may be rebased only if its text is unique and unchanged in both versions and its adjacent context is unchanged; unrelated edits are preserved. Changed or ambiguous targets must be shared again. Use the ordinary file Save command to persist an accepted edit.

In ChatGPT web, register the public URL as a custom MCP connection. In Claude web or desktop, add the same URL as a custom connector. Authenticate with the configured authorization provider. The device token belongs in ParsiWord only. The connector provides `search`, `fetch` and, with write scope, `propose_edit`. The HTTPS service and authorization provider must be reachable from the chat hosts. Account tier, enabled scopes and administrator settings govern availability.

[ChatGPT custom MCP](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) · [Claude custom MCP](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
