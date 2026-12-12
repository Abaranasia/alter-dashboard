# Roadmap

## Next

- [x] Add a top tab bar with a "+" button that opens an embedded terminal rooted at the plugins folder the app manages, so an agent (`claude`) can be launched there to scaffold new JUCE / C++ synth and VST projects.
- [x] Resume the last agent conversation automatically: launch `claude --continue` in agent terminals (falling back to plain `claude` when the project has no previous conversation) so sessions survive an app reload or restart. Limitation: it resumes the latest conversation per project folder, not per tab; per-tab restore (`--resume <id>`) is out of scope for now.
- [x] Add a "Validate plugin" action per project card that runs `pluginval` against the built plugin and shows a pass/fail badge, reusing the build-terminal pattern (command resolved from an optional manifest block; the renderer sends only `{ projectId }`).
- [ ] Discover new projects on global refresh: when the global refresh button is clicked, scan the managed plugins folder for untracked projects and add any new ones to the dashboard automatically.
- [ ] Register projects created from the "+" tab: when a new project is scaffolded through the "+" terminal, add it to the dashboard and, if possible, rename the tab to the new app's name.
