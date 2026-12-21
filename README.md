# OpenChat

**Your own AI workspace.**

OpenChat is a self-hostable AI web application built around NVIDIA AI models. It brings general-purpose conversations, learning tools and coding assistance together in one workspace.

> OpenChat is an independent project. It is not affiliated with or endorsed by Anthropic, OpenAI or NVIDIA.

## Features

### AI Chat
- Chat with AI models through the NVIDIA API.
- Streaming responses.
- Structured chart and diagram responses; Mermaid 11.12.2 is rendered locally as SVG without a CDN dependency.
- Model selection.
- Web research integration.
- File uploads and conversation exports. Requests for Word, PowerPoint, Excel, or PDF files
  are automatically exported and offered as downloads in the chat.
- Account-level preferences for the assistant's response style across Chat, Learning, and Code.

### Learning Workspace
- Dedicated learning conversations.
- Document uploads.
- Learning-focused tools and skills.
- Dictation support.
- Export options with content-aware PowerPoint themes and slide layouts.

### Code Assistant
- Dedicated coding interface.
- Project-based workspace.
- Scoped file access and file tools.
- Persistent, per-chat Linux execution sandboxes (Docker required).
- Managed terminal executions with live stdout/stderr, per-chat history, timeouts, and cancellation.
- Automatic preview registration only after an HTTP endpoint responds successfully.
- Code-focused assistance.

### Technical Foundation
- Python backend.
- HTML-based interfaces.
- SQLite for local data storage.
- One HTTP service with Chat, Learning, and Code routes.
- Designed for self-hosting.

## Project Structure

| File | Purpose |
|---|---|
| `server.py` | Main Python backend and service handlers |
| `public/index.html`, `public/lern.html`, `public/code.html` | Chat, Learning, and Code page markup |
| `public/css/` | Shared design system and page-specific stylesheets |
| `public/js/` | Shared navigation, chat renderer, and page application scripts |
| `public/js/vendor/mermaid.min.js` | Pinned local Mermaid browser runtime used by the Chat diagram renderer |
| `package.json`, `package-lock.json` | Exact Mermaid source dependency for the checked-in browser bundle |
| `pptx_design.py` | PowerPoint rendering, themes, layouts, and editable charts |
| `pptx_intelligence.py` | Content-aware PowerPoint theme and layout selection |
| `requirements.txt` | Python dependencies |
| `ARCHITEKTUR.md` | Architecture documentation |
| `test_unified_app.py`, `test_chat_renderer.py` | Unified routing and renderer regression tests |

The Chat composer exposes image attachments and selectable creation intents. The
selected intent is allowlisted by the server, stored with the user message, and
applied only to that request; document, presentation, and spreadsheet responses
continue to use the existing export controls. Document uploads are routed to the
existing Learning upload workflow rather than being presented as supported Chat
attachments.

## Requirements

- Python 3.11 or newer
- pip
- NVIDIA API key
- Git

The Code Assistant additionally requires Docker Engine and the Docker CLI.
On Windows, use Docker Desktop with the WSL 2 Linux engine. Each Code chat has
its own container and private internal Docker network; project files persist in
`CODE_DIR`. The app does not execute Code-mode commands on the Windows host.
On Linux, containers run as the OpenChat service UID/GID when the service is
unprivileged. If OpenChat runs as root, sandboxes still run as the non-root
`CODE_SANDBOX_UID` / `CODE_SANDBOX_GID` (default `1000:1000`), and only the
individual chat workspace receives matching ownership and write permissions.
Existing containers with a different mount or UID/GID are preserved and report
the mismatch rather than silently switching workspaces.

The Code terminal uses Bash built-ins and preserves `cd` between commands.
Long-running web-server commands such as `python3 server.py`, `python3 app.py`,
and `npm start` are managed by a persistent in-container process supervisor.
The runtime assigns an ephemeral internal `PORT`, checks for a real HTTP
response, and routes the application through `/preview/<chat-id>/` (the
UUID-only `/<chat-id>/` path is also accepted). Sandbox ports are not published
on the host and users do not configure application ports. Python and Node web
servers should bind to `0.0.0.0` and read the runtime-provided `PORT`. A static
`index.html` can also be previewed without creating a separate server file.

Optional features may require additional NVIDIA services or TLS configuration.

### Presentation image search

PowerPoint exports search Openverse for images filtered to CC0, public-domain,
CC BY, and CC BY-SA licenses, then fall back to Wikimedia Commons if needed.
Image source and license attribution are retained in the deck. Openverse's
anonymous API is rate-limited, so the app makes at most one Openverse image
search per presentation.

OpenChat does not scrape Google Images. Google's Custom Search JSON API is
closed to new customers and is scheduled to end on 2027-01-01; use the supported
license-filtered sources above instead.

## Installation

Clone the repository:

```bash
git clone https://github.com/Luxuscrafter25/OpenChat.git
cd OpenChat
```

Create a virtual environment:

**Windows**
```powershell
python -m venv .venv
.venv\Scripts\activate
```

**Linux / Raspberry Pi**
```bash
python3 -m venv .venv
source .venv/bin/activate
```

Install dependencies:

```bash
python -m pip install --upgrade pip
pip install -r requirements.txt
```

### Docker for Code Assistant

**Windows (PowerShell, if Docker Desktop is not installed):**

```powershell
winget install --exact --id Docker.DockerDesktop
```

Open Docker Desktop, enable its WSL 2 based Linux engine, and wait until it is
running. Verify it and fetch the Python/Node runtime image used by Code mode:

```powershell
docker info
docker pull nikolaik/python-nodejs:python3.12-nodejs22-slim
```

**Debian / Raspberry Pi OS (Docker Engine):**

```bash
sudo apt-get update
sudo apt-get install -y docker.io
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
```

Log out and back in after adding the account to the `docker` group, then verify
and fetch the runtime image:

```bash
docker info
docker pull nikolaik/python-nodejs:python3.12-nodejs22-slim
```

If Docker is not installed or its Engine is stopped, Code mode refuses to run
commands and reports the prerequisite instead of falling back to a host shell.

Configure your API key using the local configuration file or environment variables. Never commit API keys or other credentials.

Start OpenChat:

```bash
python server.py
```

## Application routes

| Area | URL |
|---|---|
| Chat | `http://localhost:8000/` |
| Learning | `http://localhost:8000/lernen` |
| Code Assistant | `http://localhost:8000/code` |

The server starts one listener on port `8000`; all three areas share the same origin, session cookie, and application navigation. The server serves styles from `/css/` and scripts from `/js/`, backed by `public/css/` and `public/js/`. Previous top-level asset URLs remain available as compatibility aliases. `LERN_PORT` and `CODE_PORT` remain accepted as legacy configuration keys but are no longer used for the app areas.

## Database

OpenChat uses SQLite for local persistence.

Database files are created locally by the application. Do not commit personal chat histories, account data, sessions or uploaded files to GitHub.

## Testing

Run the renderer and unified-app tests:

```bash
python -m unittest -v test_chat_renderer.py test_unified_app.py
```

Compile-check the main Python files:

```bash
python -m py_compile server.py pptx_design.py test_unified_app.py
```

## Security

Before exposing OpenChat to the public internet:

- Configure HTTPS.
- Keep API keys and credentials private.
- Review authentication and session handling.
- Configure request and upload limits.
- Review origin and CSRF protection.
- Use a properly configured reverse proxy.

Do not expose the application ports directly to the public internet without a security review.

## Development Status

OpenChat is under active development. Features, interfaces and internal architecture may change.

## License

No license has been specified yet. All rights remain with their respective owners until a license is added.

---

**OpenChat**  
An independent AI workspace.
