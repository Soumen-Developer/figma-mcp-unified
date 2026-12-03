<div align="center">

# 🎨 Figma MCP Unified

### Talk to your AI. It designs in Figma.

Read, create and manage Figma designs from **Claude, Cursor, VS Code, Windsurf, Gemini, Antigravity, Codex, Cline, OpenCode, Zed, Kiro, Copilot and more**: one connection for every AI app.

[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![MCP server](https://img.shields.io/badge/MCP-server-7c3aed)](https://modelcontextprotocol.io)
[![Figma](https://img.shields.io/badge/Figma-Desktop%20%2B%20Browser-F24E1E?logo=figma&logoColor=white)](https://www.figma.com)
![220 tools](https://img.shields.io/badge/tools-220-0ea5e9)
![20 AI apps](https://img.shields.io/badge/AI%20apps-20-a855f7)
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
<tr>
<td valign="top">

### 🌈 Effects & polish
Glass, noise, texture, glow, neon, neumorphism, elevation shadows and progressive blur in one sentence.

</td>
<td valign="top">

### 🔍 Visual QA
Compare a screenshot of your app with the Figma design and get the exact areas that differ.

</td>
<td valign="top">

### 🧩 FigJam & Slides
Draw flowcharts from Mermaid, read whiteboards, build and reorder slide decks.

</td>
</tr>
</table>

---

## 🧭 How it works

```mermaid
flowchart LR
    AI["🤖 Your AI app<br/>Claude · Cursor · VS Code · Windsurf<br/>Gemini · Antigravity · Codex · Cline<br/>OpenCode · Zed · Kiro · Copilot · …"]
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

Now check that everything is in place:

```bash
npm run doctor
```

It checks every AI app, the build, the Figma plugin and the live connection, and prints the exact fix for anything that's missing (✔ good · ▲ warning · ✖ problem).

### 3️⃣ Add the plugin to Figma

The plugin is the small piece that runs **inside Figma** so the AI can work on your design.

1. Open **Figma Desktop** and open any design file.
2. Click the **Figma menu** (top-left) → **Plugins** → **Development** → **Import plugin from manifest…**
3. Pick this file: `figma-mcp-unified` → `plugin` → **`manifest.json`**

> [!TIP]
> On a Mac, press <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>G</kbd> in the file window, paste `~/figma-mcp-unified/plugin/manifest.json` and press <kbd>Enter</kbd>.

The plugin works in **design files, FigJam boards and Slides decks**. Using **Dev Mode**? Figma doesn't allow one plugin in both Dev Mode and FigJam, so there's a second, optional plugin: import `figma-mcp-unified/plugin/devmode/manifest.json` the same way (it's read-only, like all Dev Mode plugins).

> [!WARNING]
> **Pick the file inside the `figma-mcp-unified` folder.** If you tried other Figma bridge plugins before, Figma may list them too. They use a different connection and won't work with this server. The right one is called **Figma MCP Unified**.

### 4️⃣ Start the plugin in your file

1. In your design file (or FigJam board, or Slides deck): **Figma menu → Plugins → Development → Figma MCP Unified**
2. A small sci-fi panel opens. Wait for 🟢 **Connected** and `[ONLINE]` (it says `[SEARCHING]` until your AI app is running).
3. Leave that window open while you work. Shrink it with the arrow button; it keeps showing the connection status.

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
- *Generate starter HTML + CSS for the selected frame into `./out`, with its images and icons.*
- *Download all images and icons from this screen into `./assets`.*
- *Give me the CSS of the selected layer.*
- *Write a design-system rules file for Cursor/Claude from this Figma file (`.cursor/rules/design-system.mdc`).*
- *Make this screen in SwiftUI.* / *…in Flutter.*

</details>

<details>
<summary><b>🔍 Check your app against the design</b></summary>

- *Compare `screenshots/login.png` with the Login frame and show me what's different.*
- *What changed in this file since you started?*
- *Compare version X of this file with today's version.* (needs a Figma token)

</details>

<details>
<summary><b>🌈 Effects</b></summary>

- *Make the selected card glassmorphism.* · *Add a neon glow in #22D3EE to the button.*
- *Add subtle noise/grain to the hero background.* · *Use Figma's new Glass effect on the panel.*
- *Create elevation shadow styles 1–5 for my design system.*
- *Add a progressive blur to the top of the image.*

</details>

<details>
<summary><b>🧩 Components, text & colors</b></summary>

- *Add a TEXT property "Label" and a BOOLEAN "Show icon" to the Button component and wire them to the layers.*
- *Copy the overrides of the first card to the other five cards.*
- *Replace every "Sign up" with "Get started" on this page, keep the styling.*
- *Make the word "Free" bold and purple in the selected text.*
- *List every color used on this page and bind #2563EB to the variable brand/primary.*
- *Rename all rectangles in this frame to "Card 01", "Card 02", …*
- *Add Dev Mode notes to the header explaining spacing and fonts.*
- *Save a checkpoint of this frame before you redesign it.*

</details>

<details>
<summary><b>📋 FigJam & 🎞️ Slides</b></summary>

- *Draw this flow in FigJam:* `flowchart TD; A[Start] --> B{Logged in?}; B -->|yes| C[Dashboard]; B -->|no| D[Login]`
- *Read this whiteboard and summarize the stickies by section.*
- *Make a table with 4 columns: Task, Owner, Status, Due date.*
- *In Slides: add 3 slides after the title, then use a Smart Animate transition between them.*

</details>

---

## 🤖 Supported AI apps

`npm run setup` (or `npm run agents:install`) connects all of these automatically if they're installed, and `npm run doctor` confirms each one:

| App | Our server | Figma's official server (for browser files) | Skill |
|---|:-:|:-:|:-:|
| Claude Code | ✅ | ✅ turned on automatically | ✅ |
| Claude Desktop | ✅ | ➕ add **Figma** under *Settings → Connectors* | |
| Cursor | ✅ | ✅ | |
| VS Code (Copilot) · VS Code Insiders | ✅ | ✅ | |
| Windsurf | ✅ | ✅ | |
| Gemini CLI | ✅ | ✅ | |
| Antigravity | ✅ | ✅ | |
| Codex | ✅ | ➕ add it yourself if your version supports remote servers | ✅ |
| Hermes | ✅ | ➖ | ✅ |
| Cline · Roo Code | ✅ | ➖ | |
| Kiro | ✅ | ➖ | |
| OpenCode | ✅ | ✅ | |
| Zed | ✅ | ➖ | |
| Amazon Q CLI | ✅ | ➖ | |
| LM Studio | ✅ | ➖ | |
| GitHub Copilot CLI | ✅ | ➖ | |
| Qwen Code | ✅ | ✅ | |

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

**First, run the check:** `npm run doctor` (in the `figma-mcp-unified` folder). It tells you exactly what's wrong and how to fix it.

| Problem | Fix |
|---|---|
| AI says **"No plugin connected"** | Open your file in Figma Desktop → Plugins → Development → **Figma MCP Unified** and wait for **Connected**. |
| Plugin says **Connecting… / [SEARCHING]** | 1. Make sure your AI app is open. 2. Close the plugin and start it again. 3. Check it's **Figma MCP Unified** (not another bridge plugin). |
| Plugin closed after an update | Updating rebuilds the plugin and Figma closes it. Just start it again from Plugins → Development. |
| doctor: *"running v1.0.0, built v1.1.0"* | An AI app still runs the old server. Restart your AI apps. |
| *"Limited to 1 modes"* | Free/Starter Figma plans allow one mode per variable collection. Use one mode, or upgrade. |
| Plugin isn't in the menu | Do step 3 of [setup](#-set-it-up-in-5-steps) again with `figma-mcp-unified/plugin/manifest.json` (importing again updates it). In Dev Mode use `plugin/devmode/manifest.json`. |
| AI doesn't know about Figma | Restart the AI app. Still nothing? Run `npm run agents:install` in the folder and restart again. |
| It changed the wrong file | Say which file: *"in the file called X"*, or paste its link. |
| **"Rate limit"** message | That's the Figma token limit. Use the desktop plugin instead. |
| "Code context" needs a **Dev Mode seat** | `get_code_context` uses Figma's own Dev Mode server, which needs a Dev or Full seat. Ask for *"design context"*, *"the CSS"* or *"generate code"* instead. Those work on every plan. |
| Library tools say *"permission"* | Close and reopen the plugin once after updating so Figma reads the new plugin permissions. |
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
- 🛟 Risky redesign? Ask for a **checkpoint** first; it can be restored later.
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
<summary><b>All tools (220)</b></summary>

- **Start** · `figma_status` `parse_figma_url` `list_files` `get_viewport` `notify`
- **Read** · `get_document` `get_node` `get_nodes` `get_children` `get_selection` `get_metadata` `get_layout_tree` `get_design_context` `get_styles` `get_local_styles` `get_variable_defs` `get_local_variables` `search_nodes` `search_components` `search_styles` `search_variables` `get_prototype_connections` `trace_prototype_flow` `get_screenshot` `save_screenshots` `view_node` `scan_text_nodes` `get_colors_used` `get_annotations` `get_plugin_data` `get_instance_overrides` `find_instances` `get_document_changes` `find_free_space`
- **Create** · `build_screen` `create_frame` `create_text` `create_shape` `create_ellipse` `create_line` `create_polygon` (stars too) `create_vector` `create_svg` `create_image` `create_section` `create_page` `create_component` `create_component_from_node` `combine_as_variants` `create_instance` `import_html_layers` `list_fonts` `list_components`
- **Edit** · `set_node_properties` `set_text_content` `set_text_contents` `set_text_properties` `set_text_style` `style_text_range` `find_replace_text` `set_fills` `set_solid_fill` `set_gradient_fill` `set_image_fill` `set_strokes` `set_stroke_properties` `set_corner_radius` `set_effects` `set_blend_mode` `set_mask` `boolean_operation` `outline_stroke` `set_auto_layout` `set_layout_align` `set_layout_grids` `set_node_constraints` `set_size_limits` `set_clips_content` `resize_nodes` `move_nodes` `set_rotation` `reorder_node` `clone_nodes` `duplicate_nodes` `duplicate_with_offset` `group_nodes` `ungroup_node` `ungroup_nodes` `reparent_nodes` `move_to_page` `align_to_grid` `distribute_horizontally` `distribute_vertically` `place_below` `place_right_of` `fit_to_content` `rename_nodes` `replace_color` `set_node_visibility` `set_selection` `scroll_and_zoom_into_view` `set_plugin_data` `checkpoint` `delete_nodes` `run_script` (opt-in)
- **Effects** · `apply_effects` (glass, glassmorphism, frosted, noise, grain, duotone-noise, texture, glow, neon, neumorphism, pressed, inner-glow, elevation-1…5, progressive-blur, soft/hard/long shadow, or raw GLASS/NOISE/TEXTURE/blur effects) `create_effect_style` `create_elevation_styles` `create_grid_style`
- **Components** · `add_component_property` `edit_component_property` `delete_component_property` `bind_component_property` `set_instance_properties` `copy_instance_overrides` `reset_instance_overrides` `swap_instance` `detach_instance` `arrange_component_set`
- **Design system** · `design_system_report` `lint_design` `audit_accessibility` `export_tokens` `import_tokens` `create_design_system_rules` `create_variable_collection` `create_variable` `set_variable` `unbind_variable` `set_variable_mode` `rename_variable` `delete_variables` `delete_variable_collection` `rename_variable_collection` `add_mode` `rename_mode` `delete_mode` `create_paint_style` `create_text_style` `apply_style` `apply_paint_style` `delete_style` `set_description` `generate_component_doc` `check_design_parity` `list_library_variables` `import_library_variable` `import_library_style`
- **Dev Mode notes** · `get_annotations` `set_annotations`
- **Design → code** · `get_css` `generate_code` (HTML/React · CSS/Tailwind/inline) `download_assets` `compare_images` (visual diff) `get_code_context` `desktop_mcp_tools` `desktop_mcp_call`
- **Pages & prototype** · `set_current_page` `rename_page` `duplicate_page` `reorder_page` `delete_page` `set_reactions` `add_reaction` `remove_reaction` `set_flow_starting_point` `get_motion_styles` `get_node_motion` `apply_animation_style` `remove_animation_style` `apply_manual_keyframe_track` `remove_manual_keyframe_track` `set_timeline_duration` (Motion API, beta)
- **FigJam** · `read_board` `create_diagram` (Mermaid or nodes/edges) `create_sticky` `set_sticky` `create_connector` `set_connector` `create_shape_with_text` `set_shape_type` `create_section` `set_section` `create_table` `set_table_cell` `insert_table_row` `insert_table_column` `remove_table_row` `remove_table_column` `resize_table_row` `resize_table_column` `move_table_row` `move_table_column` `create_code_block` `set_code_block` `create_link_preview`
- **Slides** · `list_slides` `create_slide` `reorder_slides` `set_slide_transition` `focus_slide`
- **REST** (needs `FIGMA_PAT`) · `rest_get_file` (incl. old versions) `rest_get_nodes` `rest_export_images` `rest_get_image_fills` `rest_get_components` `rest_get_styles` `rest_get_variables` `rest_get_comments` `rest_post_comment` `rest_delete_comment` `rest_comment_reactions` `rest_get_versions` `rest_diff_versions` `rest_list_files` `rest_get_me` `rest_get_team_library` `rest_get_library_item` `rest_dev_resources` `rest_webhooks` `rest_library_analytics` `rest_api` (any endpoint)

AI apps also receive usage guidance as MCP server instructions; Claude Code, Codex and Hermes additionally get the skill in [`skills/figma-unified/SKILL.md`](skills/figma-unified/SKILL.md).

</details>

<details>
<summary><b>Setup options, manual config and settings</b></summary>

`node scripts/install.mjs` options: `--dry-run` · `--only cursor,claude-code` · `--uninstall` · `--no-official` · `--enable-run-script` · `--save-pat` (with `FIGMA_PAT` set) · `--node /path/to/node`

`node scripts/install.mjs --only` names: `claude-code` `claude-desktop` `cursor` `vscode` `vscode-insiders` `windsurf` `gemini` `antigravity` `codex` `hermes` `cline` `roo-code` `kiro` `opencode` `zed` `amazon-q` `lm-studio` `copilot-cli` `qwen-code`

Manual config for most MCP apps (`mcpServers`; VS Code uses `servers` with `"type": "stdio"`):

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

<details>
<summary>Other formats (OpenCode, Zed, Codex, Copilot CLI)</summary>

```jsonc
// OpenCode — ~/.config/opencode/opencode.json
{ "mcp": { "figma-mcp-unified": { "type": "local", "command": ["node", "/full/path/server/dist/index.js"], "enabled": true } } }

// Zed — settings.json
{ "context_servers": { "figma-mcp-unified": { "source": "custom", "command": "node", "args": ["/full/path/server/dist/index.js"] } } }

// GitHub Copilot CLI — ~/.copilot/mcp-config.json
{ "mcpServers": { "figma-mcp-unified": { "type": "local", "command": "node", "args": ["/full/path/server/dist/index.js"], "tools": ["*"] } } }
```

```toml
# Codex — ~/.codex/config.toml
[mcp_servers.figma-mcp-unified]
command = "node"
args = ["/full/path/server/dist/index.js"]
```

</details>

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
npm run build       # build server and plugin (Figma closes a running plugin when it's rebuilt)
npm run typecheck   # type-check the plugin
npm run smoke       # start the server, list tools, call figma_status
npm run doctor      # check agents, build, plugin import, bridge, Dev Mode MCP, token
npm run test:unit   # offline tests (Mermaid parser, PNG diff, code generator)
npm run test:live   # call every tool against the Figma files that have the plugin open
                    # (design, FigJam and Slides; it cleans up after itself)
npm test            # unit + smoke + doctor
```

```text
server/src/
  index.ts            MCP server entry (stdio) + leader/follower bridge on :1995
  tools.ts            core bridge tools
  unified-tools.ts    status, REST, Dev Mode, build_screen, design-system tools
  extra-tools.ts      annotations, components, effects, text, colors, code, visual QA, FigJam, Slides, REST extras
  toolkit-adapter.ts  mounts the toolkit tools (toolkit/)
  codegen.ts          HTML/React code generator
  png.ts              PNG decode/encode + pixel diff (compare_images)
  mermaid.ts          Mermaid flowchart parser (create_diagram)
  tokens.ts           token export formats
  backends/           REST API + Dev Mode MCP clients
plugin/src/
  main/code.ts        plugin core
  main/unified.ts     screen builder, lint, accessibility, tokens
  main/extras.ts      handlers for extra-tools.ts
  main/toolkit/       toolkit command handlers
  html-import/        HTML-to-layers renderer
  ui/                 the plugin panel (SciFiBanner.tsx, App.tsx)
scripts/              installer, doctor, smoke/unit/live test harnesses
skills/               AI agent skill
```

</details>

---

<div align="center">

MIT © Soumen-Developer · includes MIT-licensed open-source code, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

</div>
