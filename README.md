<div align="center">

# 🎨 Figma MCP Unified

### Talk to your AI. It designs in Figma.

Read, create and manage Figma designs from **Claude, Cursor, VS Code, Windsurf, Gemini, Codex and Hermes**: one connection for every AI app.

[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![MCP server](https://img.shields.io/badge/MCP-server-7c3aed)](https://modelcontextprotocol.io)
[![Figma](https://img.shields.io/badge/Figma-Desktop%20%2B%20Browser-F24E1E?logo=figma&logoColor=white)](https://www.figma.com)
![150+ tools](https://img.shields.io/badge/tools-150%2B-0ea5e9)
![macOS | Windows | Linux](https://img.shields.io/badge/macOS%20%7C%20Windows%20%7C%20Linux-555555)

[**🚀 Get started**](#-set-it-up-in-5-steps) · [💬 What to ask](#-what-can-you-ask) · [🧯 Troubleshooting](#-something-not-working) · [🔧 Developers](#-for-developers)

</div>

---

## ✨ What it does

<table>
<tr>
<td width="33%" valign="top">

### 👀 See your designs
Your AI reads pages, frames, colors, fonts and spacing, and even **looks at screenshots** of your work.

</td>
<td width="33%" valign="top">

### ✏️ Create screens
*"Make a login screen for iPhone"* becomes a real, editable Figma frame with auto layout, in one go.

</td>
<td width="33%" valign="top">

### 🛠️ Edit anything
Colors, text, sizes, layout, components, variants, prototypes, FigJam boards and tables.

</td>
</tr>
<tr>
<td valign="top">

### 🎨 Run your design system
Health score, lint, accessibility check, color and spacing **variables**, styles, component docs.

</td>
<td valign="top">

### 💻 Design → code
Get code-ready details, or export tokens to **CSS, Tailwind, SCSS, JSON, TypeScript, Swift, Flutter**.

</td>
<td valign="top">

### 🔌 Works everywhere
Every major AI app, on **Mac, Windows and Linux**, for files in **Figma Desktop or the browser**.

</td>
</tr>
</table>

---

## 🧭 How it works

```mermaid
flowchart LR
    AI["🤖 Your AI app<br/>Claude · Cursor · VS Code<br/>Windsurf · Gemini · Codex · Hermes"]
    MCP["🎨 Figma MCP Unified"]
    P["🖥️ Plugin in Figma Desktop<br/>read + write, no limits"]
    R["🌐 Figma REST API<br/>read any file, incl. browser"]
    D["💻 Figma Dev Mode<br/>code-ready details"]
    O["☁️ Figma's official server<br/>edit browser files"]
    AI --> MCP
    MCP --> P
    MCP --> R
    MCP --> D
    AI -.-> O
```

> **What's an "MCP"?** It's a plug that lets an AI app use another app. This project is the plug between your AI app and Figma. It automatically picks the best way to reach your file.

---

## 📋 What you need

| | You need | How to check / get it |
|:-:|---|---|
| 💻 | A Mac or Windows computer | Linux works too, see [browser files](#-files-open-in-the-browser) |
| 🎨 | **Figma Desktop** (free) | [figma.com/downloads](https://www.figma.com/downloads/), then log in |
| 🟢 | **Node.js 20 or newer** | In Terminal type `node -v`. Need it? Install the **LTS** from [nodejs.org](https://nodejs.org) |
| 📦 | **Git** (optional) | `git --version`. No Git? Use **Download ZIP** in step 1 |
| 🤖 | An AI app | Any one from the list [below](#-supported-ai-apps) |

> [!TIP]
> **Terminal** is the app where you type commands. On a Mac press <kbd>⌘</kbd> <kbd>Space</kbd>, type *Terminal* and press <kbd>Enter</kbd>. On Windows press <kbd>⊞ Win</kbd>, type *PowerShell* and press <kbd>Enter</kbd>.

---

## 🚀 Set it up in 5 steps

> ⏱️ About 10 minutes, one time only.

### 1️⃣ Download it

Paste this into Terminal and press <kbd>Enter</kbd>:

```bash
git clone https://github.com/Soumen-Developer/figma-mcp-unified.git ~/figma-mcp-unified
```

<details>
<summary>No Git? Download the ZIP instead</summary>

On this GitHub page click the green **Code** button → **Download ZIP**. Unzip it, rename the folder to `figma-mcp-unified` and move it to your home folder.

</details>

### 2️⃣ Install it and connect your AI apps

```bash
cd ~/figma-mcp-unified
npm run setup
```

This takes 1–3 minutes. It installs everything and adds Figma to **every AI app on your computer**. At the end you'll see:

```text
  claude-code        configured   ...
  cursor             configured   ...
  vscode             skipped      not installed
```

✅ **configured** means it's done for that app &nbsp;·&nbsp; ⏭️ **skipped** means that app isn't installed (that's fine) &nbsp;·&nbsp; 💾 your old settings are backed up first.

### 3️⃣ Add the plugin to Figma

The plugin is the small piece that runs **inside Figma** so the AI can work on your design.

1. Open **Figma Desktop** and open any design file.
2. Click the **Figma menu** (top-left) → **Plugins** → **Development** → **Import plugin from manifest…**
3. Pick this file: `figma-mcp-unified` → `plugin` → **`manifest.json`**

> [!TIP]
> On a Mac, press <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>G</kbd> in the file window, paste `~/figma-mcp-unified/plugin/manifest.json` and press <kbd>Enter</kbd>.

> [!WARNING]
> **Pick the file inside the `figma-mcp-unified` folder.** If you tried other Figma bridges before, Figma may also show **"Figma MCP Bridge"**. That's a different plugin and it won't connect. The right one is called **Figma MCP Unified**.

### 4️⃣ Start the plugin in your file

1. In your design file: **Figma menu → Plugins → Development → Figma MCP Unified**
2. A small window opens. Wait for 🟢 **WebSocket Connected**.
3. Leave that window open while you work. You can shrink it with the arrow button.

### 5️⃣ Restart your AI app and say hi

Close and reopen your AI app, then type:

```text
Check my Figma connection with figma_status and tell me what you can do.
```

If it replies with your file name, 🎉 **you're all set!**

---

## 🔁 Every day

Three things must be on for the AI to work in Figma:

| | Checklist | How |
|:-:|---|---|
| 1 | 🎨 Figma Desktop is open with your file | Just open it |
| 2 | 🟢 The plugin runs **in that file** and says **Connected** | Plugins → Development → Figma MCP Unified |
| 3 | 🤖 Your AI app is open | The connection starts with your AI app |

**Pro tips**

- 🖱️ **Select something** in Figma, then say *"the selected frame"*. The AI sees your selection.
- 🔗 **Or paste a link**: right-click a frame → **Copy link to selection** → paste it in the chat.
- 📸 **Ask it to check its work**: *"show me a picture of what you made"*.
- ↩️ **Oops?** Press <kbd>⌘</kbd> <kbd>Z</kbd> / <kbd>Ctrl</kbd> <kbd>Z</kbd> in Figma. Undo works for AI changes too.

---

## 💬 What can you ask?

Copy any of these into your AI app.

<details open>
<summary><b>👀 Look at a design</b></summary>

- *Describe the selected frame: layout, colors, fonts and spacing.*
- *Show me a picture of the selected frame.*
- *List all the pages and main frames in this file.*
- *Which components does this file have?*

</details>

<details open>
<summary><b>✏️ Create new designs</b></summary>

- *Create a mobile login screen (iPhone size) with a title, email and password fields and a blue Sign in button.*
- *Create a desktop landing page (1440 wide) for a coffee shop: header with menu, hero section with a button, 3 feature cards and a footer.*
- *Make the same page for tablet and iPhone and put them next to the desktop one.*
- *Use the components and colors that already exist in this file.*

📐 **Screen sizes it knows:** `desktop` 1440 · `desktop-hd` 1920 · `laptop` 1280 · `tablet` 834 · `tablet-landscape` · `mobile-web` 390 · `iphone` 393 · `iphone-pro-max` 440 · `iphone-se` 375 · `android` 412 · `android-compact` 360 · `ipad-mini` · `watch`

</details>

<details>
<summary><b>🛠️ Change existing designs</b></summary>

- *Make all buttons on this page 12px rounded and blue #2563EB.*
- *Change the title text to "Welcome back" and make it bold.*
- *Turn this frame into auto layout with a 16px gap and 24px padding.*
- *Rename the layers in the selected frame so they describe what they are.*

</details>

<details>
<summary><b>🎨 Design system (colors, fonts, components)</b></summary>

- *Give my design system a health score and tell me the top fixes.*
- *Check this page for problems (colors not using variables, missing text styles, bad names).*
- *Check if the text is readable (WCAG contrast) and if buttons are big enough to tap.*
- *Create color variables: primary #2563EB, secondary #9333EA, with Light and Dark modes.*
- *Export my colors and spacing as a Tailwind config to `tailwind.tokens.js`.* (also CSS, SCSS, JSON, TypeScript, Swift, Dart/Flutter)
- *Write documentation for the Button component.*
- *Compare the Button component in Figma with `src/components/Button.tsx`.*

</details>

<details>
<summary><b>💻 Design → code</b></summary>

- *Build the selected frame in React with Tailwind.*
- *Make this screen in SwiftUI.* / *…in Flutter.*

</details>

<details>
<summary><b>📋 FigJam</b></summary>

- *Make a table with 4 columns: Task, Owner, Status, Due date.*
- *Add a sticky note for each of these ideas: …*

</details>

---

## 🤖 Supported AI apps

`npm run setup` connects all of these automatically if they're installed:

| App | Our server | Figma's official server (for browser files) |
|---|:-:|:-:|
| Claude Code | ✅ | ✅ turned on automatically |
| Claude Desktop | ✅ | ➕ add **Figma** under *Settings → Connectors* |
| Cursor | ✅ | ✅ |
| VS Code (Copilot) | ✅ | ✅ |
| Windsurf | ✅ | ✅ |
| Gemini CLI | ✅ | ✅ |
| Codex | ✅ | ➕ add it yourself if your version supports remote servers |
| Hermes | ✅ | ➖ |

Using another app? See [manual setup](#-for-developers).

---

## 🌐 Files open in the browser

Figma doesn't run plugins that are still in development inside the browser, so pick one of these:

| You want to… | Do this |
|---|---|
| ✏️ **Read and edit** (easiest) | Open the same file in **Figma Desktop** and run the plugin (steps 3–4). |
| 👀 **Only read** a browser file | Set up a Figma token (below), then paste the file's link into your chat. |
| ☁️ **Edit** a browser file, or you're on **Linux** | Use **Figma's official server** (named `figma`), which setup also added. The first time, your AI app asks you to log in to Figma (in Claude Code type `/mcp`). |

<details>
<summary><b>🔑 How to set up a Figma token</b></summary>

1. In Figma: click your avatar → **Settings** → **Security** → **Personal access tokens** → **Generate new token**.
2. Give it read access to file content, comments and variables. Copy the token (it starts with `figd_`).
3. In Terminal (put your token in place of `figd_xxx`):

   ```bash
   cd ~/figma-mcp-unified
   FIGMA_PAT=figd_xxx node scripts/install.mjs --save-pat
   ```

The token is saved only on your computer, in a private file.

> [!NOTE]
> Figma limits how often a token can be used. On free plans and View/Collab seats that's only a few times a month, so use the desktop plugin when you can. It has no limits.

</details>

---

## 🧯 Something not working?

| Problem | Fix |
|---|---|
| AI says **"No plugin connected"** | Open your file in Figma Desktop → Plugins → Development → **Figma MCP Unified** and wait for **Connected**. |
| Plugin window says **Disconnected** | 1. Make sure your AI app is open. 2. Close the plugin and start it again. 3. Check it's **Figma MCP Unified**, not "Figma MCP Bridge". |
| Plugin isn't in the menu | Do step 3 of [setup](#-set-it-up-in-5-steps) again with `figma-mcp-unified/plugin/manifest.json`. |
| AI doesn't know about Figma | Restart the AI app. Still nothing? Run `npm run agents:install` in the folder and restart again. |
| It changed the wrong file | Say which file: *"in the file called X"*, or paste its link. |
| **"Rate limit"** message | That's the Figma token limit. Use the desktop plugin instead. |
| "Code context" needs a **Dev Mode seat** | That feature needs a Figma plan with Dev Mode. Ask for *"design context"* instead. That one works on every plan. |
| A font looks wrong | Missing fonts fall back to **Inter**. Install the font, or ask *"list available fonts"*. |
| Undo the AI's changes | <kbd>⌘</kbd> <kbd>Z</kbd> in Figma, or **File → Show version history**. |
| Remove this project | Run `npm run agents:uninstall` in the folder, then remove the plugin in Figma (*Plugins → Manage plugins*). |

> [!TIP]
> Still stuck? Ask your AI: *"Run figma_status and explain what's wrong."*

---

## 🔒 Safety

- 🎯 The AI can only change files where **you** started the plugin.
- 🗑️ Deleting layers needs an extra confirmation.
- 🧪 Running custom code in Figma (`run_script`) stays **off** unless you turn it on.
- 🔑 Your Figma token never leaves your computer (`~/.figma-mcp-unified/config.json`, readable only by you).
- 💾 Every settings file is backed up before setup changes it.

---

## 🔧 For developers

<details>
<summary><b>Architecture</b></summary>

| Route | Read | Write | Browser files | Needs |
|---|:-:|:-:|:-:|---|
| Plugin bridge (`ws://localhost:1995`) | ✅ | ✅ | ❌ until the plugin is published | Figma Desktop + plugin running |
| Figma REST API | ✅ | comments | ✅ | `FIGMA_PAT` |
| Figma Desktop Dev Mode MCP (`127.0.0.1:3845`) | ✅ code context | ❌ | ❌ | Seat with Dev Mode |
| Figma official remote MCP (`mcp.figma.com`) | ✅ | ✅ (`use_figma`, beta) | ✅ | Figma login |

Several AI apps can run at the same time: the first server becomes the leader that the plugin connects to, and the others route through it. Read tools fall back to the REST API automatically when the plugin isn't connected and a Figma URL is passed as `fileKey`.

</details>

<details>
<summary><b>All tools (150+)</b></summary>

- **Start** · `figma_status` `parse_figma_url` `list_files`
- **Read** · `get_document` `get_node` `get_nodes` `get_children` `get_selection` `get_metadata` `get_layout_tree` `get_design_context` `get_styles` `get_local_styles` `get_variable_defs` `get_local_variables` `search_nodes` `search_components` `search_styles` `search_variables` `get_prototype_connections` `trace_prototype_flow` `get_screenshot` `save_screenshots` `view_node`
- **REST** · `rest_get_file` `rest_get_nodes` `rest_export_images` `rest_get_components` `rest_get_styles` `rest_get_variables` `rest_get_comments` `rest_post_comment` `rest_get_versions` `rest_list_files`
- **Dev Mode MCP** · `get_code_context` `desktop_mcp_tools` `desktop_mcp_call`
- **Create** · `build_screen` `create_frame` `create_text` `create_shape` `create_ellipse` `create_line` `create_svg` `create_image` `create_section` `create_page` `create_component` `create_component_from_node` `combine_as_variants` `create_instance` `import_html_layers` `list_fonts` `list_components`
- **Edit** · `set_node_properties` `set_text_content` `set_text_properties` `set_text_style` `set_fills` `set_solid_fill` `set_gradient_fill` `set_strokes` `set_stroke_properties` `set_corner_radius` `set_effects` `set_auto_layout` `set_layout_align` `set_node_constraints` `set_size_limits` `set_clips_content` `resize_nodes` `move_nodes` `set_rotation` `reorder_node` `clone_nodes` `duplicate_nodes` `duplicate_with_offset` `group_nodes` `ungroup_node` `ungroup_nodes` `reparent_nodes` `move_to_page` `align_to_grid` `distribute_horizontally` `distribute_vertically` `place_below` `place_right_of` `fit_to_content` `swap_instance` `detach_instance` `delete_nodes` `run_script` (opt-in)
- **Design system** · `design_system_report` `lint_design` `audit_accessibility` `export_tokens` `import_tokens` `create_variable_collection` `create_variable` `set_variable` `unbind_variable` `set_variable_mode` `rename_variable` `delete_variables` `delete_variable_collection` `rename_variable_collection` `add_mode` `rename_mode` `delete_mode` `create_paint_style` `create_text_style` `apply_style` `apply_paint_style` `delete_style` `set_description` `generate_component_doc` `check_design_parity`
- **Pages & prototype** · `set_current_page` `rename_page` `duplicate_page` `delete_page` `set_reactions` `add_reaction` `remove_reaction` `set_flow_starting_point` + motion/keyframe tools (beta)
- **FigJam** · `create_sticky` `set_sticky` `create_connector` `set_connector` `create_shape_with_text` `set_shape_type` `set_section` `create_table` `set_table_cell` table row/column tools `create_code_block` `set_code_block` `create_link_preview`

AI apps also receive usage guidance as MCP server instructions; Claude Code and Hermes additionally get the skill in [`skills/figma-unified/SKILL.md`](skills/figma-unified/SKILL.md).

</details>

<details>
<summary><b>Setup options, manual config and settings</b></summary>

`node scripts/install.mjs` options: `--dry-run` · `--only cursor,claude-code` · `--uninstall` · `--no-official` · `--enable-run-script` · `--save-pat` (with `FIGMA_PAT` set) · `--node /path/to/node`

Manual config for any MCP app:

```json
{
  "mcpServers": {
    "figma-mcp-unified": {
      "command": "node",
      "args": ["/full/path/to/figma-mcp-unified/server/dist/index.js"]
    }
  }
}
```

| Setting | Default | What it does |
|---|---|---|
| `FIGMA_PAT` | — | Figma token for the REST route (or `--save-pat`) |
| `FIGMA_BRIDGE_PORT` | `1995` | Server ↔ plugin port (if changed, rebuild the plugin with `VITE_FIGMA_BRIDGE_WS` and update `plugin/manifest.json`) |
| `FIGMA_BRIDGE_HOST` | `127.0.0.1` | `0.0.0.0` only if the plugin runs on another computer on a trusted network |
| `FIGMA_DESKTOP_MCP_URL` | `http://127.0.0.1:3845/mcp` | Figma Desktop's Dev Mode MCP server |
| `FIGMA_BRIDGE_ENABLE_RUN_SCRIPT` | off | `1` turns on `run_script` |

</details>

<details>
<summary><b>Build and test</b></summary>

```bash
npm run deps        # install dependencies (server + plugin)
npm run build       # build server and plugin
npm run typecheck   # type-check the plugin
npm run smoke       # start the server, list tools, call figma_status
```

```text
server/src/
  tools.ts            base tools (gethopp)
  unified-tools.ts    status, REST, Dev Mode, build_screen, design-system tools
  backends/           REST API + Dev Mode MCP clients
  magic-spells/       ported magic-spells tools
  tokens.ts           token export formats
plugin/src/main/
  code.ts             plugin core
  unified.ts          screen builder, lint, accessibility, tokens
  magic-spells/       ported plugin handlers
scripts/              installer, smoke test
skills/               AI agent skill
```

</details>

---

<div align="center">

**Built on** [gethopp/figma-mcp-bridge](https://github.com/gethopp/figma-mcp-bridge) · [magic-spells/figma-mcp-bridge](https://github.com/magic-spells/figma-mcp-bridge) · html-figma by Sergei Savelev. All MIT, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

MIT © Soumen-Developer

</div>
