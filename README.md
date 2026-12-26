# AI Engineering Quest

**[Play the game on Cloudflare](https://ai-engineering-quest.hrm-agents.workers.dev/)** · **[MIT License](LICENSE)**

[![AI Engineering Quest live landing page showing the beginner quest card and the Start your quest button](docs/images/landing-page.webp)](https://ai-engineering-quest.hrm-agents.workers.dev/)

AI Engineering Quest is an open-source browser game.

Learn AI engineering by reading a short lesson, solving a hands-on challenge, and checking the rule behind the result. The game includes 20 phases across six volumes, from setup and math foundations to multi-agent systems and capstone projects.

The game has readings for 487 of the 542 lessons in the source course. Phases 5, 11, 13, 14 and 15 leave out 55 lessons, and the readings in phases 18 and 19 are rewritten as short texts. The Credits page in the game lists the missing lessons with links to the source.

## Play locally

1. Clone this repository and open its root directory.
2. Start a local server with Python 3.

   ```sh
   python3 -m http.server 8000 --bind 127.0.0.1 --directory ai-engineering-game/game
   ```

3. Open [the game](http://127.0.0.1:8000/) and choose **Start your quest**.

The browser version uses static HTML, CSS, and JavaScript. It runs without an install step, account, or API key. Progress is stored in the current browser. Use **Transfer** in the chapter hall to move progress to another browser.

## What a quest looks like

In the setup phase, sort computers into **Plain PyTorch** or **CUDA PyTorch**. Submit the arrangement to see your score and the reason each build fits its hardware.

## Project layout

| Path | Purpose |
| --- | --- |
| `ai-engineering-game/game/index.html` | Start page with a real quest example |
| `ai-engineering-game/game/play.html` | Chapter hall, lesson reader, and challenges |
| `ai-engineering-game/game/data/` | Phase catalog, lessons, and challenge data |
| `ai-engineering-game/game/src/` | Game engine, interface, and progress handling |
| `ai-engineering-game/game/sw.js` | Service worker for offline play |

## What the project builds on

- **Curriculum.** Rohit Ghumare’s [AI Engineering from Scratch](https://github.com/rohitg00/ai-engineering-from-scratch) provided the lessons and technical examples adapted into quests.
- **Game engine.** [Agent-AI](docs/ENGINE-ORIGIN.md) provided the chapter flow, reading system, and progress handling.
- **Development harness.** Game-Anything supported local development and playtesting.

## Tools used to build it

- **AI-assisted development.** The original three work lanes used Claude, OpenAI Codex, and Gemini through Google Antigravity, coordinated in T3 Code.
- **Game and content.** HTML, CSS, and JavaScript power the game. Node.js and Python support content preparation and answer checks. Markdown-it renders lesson text, and Temml renders math.
- **Design and testing.** The landing page takes its design direction from a 21st.dev reference. OpenAI ImageGen helped create the landing artwork and character. Playwright supported browser testing.
- **Hosting.** GitHub hosts the public source, and Cloudflare Workers serves the static game.

## License

Project code is open source under the [MIT License](LICENSE). The upstream lesson material retains its [license and copyright notice](source/LICENSE). See [Third-Party Notices](THIRD_PARTY_NOTICES.md) for bundled fonts and other assets.
