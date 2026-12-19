# OpenChat

**Your own AI workspace.**

OpenChat is a self-hostable AI web application built around NVIDIA AI models. It brings general-purpose conversations, learning tools and coding assistance together in one workspace.

> OpenChat is an independent project. It is not affiliated with or endorsed by Anthropic, OpenAI or NVIDIA.

## Features

### AI Chat
- Chat with AI models through the NVIDIA API.
- Streaming responses.
- Model selection.
- Web research integration.
- File uploads and conversation exports, including editable PowerPoint decks.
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
