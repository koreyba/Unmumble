# Mobile pull requests

- Use `fix(mobile): <summary>` for a native fix and `feat(mobile): <summary>` for a new native capability. Follow this rule for mixed PRs too. Squash with the PR title.
- Shared screens, OTA, tests and store listings do not need a native release. Use `chore(mobile):` for build maintenance and `docs:` for documentation.
- Leave versions, lockfile version fields and the changelog to Release Please. Keep its generated release PR separate and merge it only when a release is requested.
- Merging the release PR submits the signed AAB to both Google Play closed tracks (`alpha` and `group-beta`) in one edit. Check [Publishing overview and the release notes](mobile/GOOGLE_PLAY.md) first.
- Run `npm test --prefix mobile` with full Git history. See [mobile/README.md](mobile/README.md) for builds, tags and draft recovery.
