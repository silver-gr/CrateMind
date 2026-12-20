[Ελληνικά](COMPATIBILITY.md) · **English**

# What 1.x promises for your data

This applies from 1.0.0 to every 1.x version (1.0, 1.1, 1.2 …). A 2.0 may change some of this, and if so, its release notes will say so.

## The collection

- A collection opened by 1.x opens in every later 1.x, with everything you have given it: ratings, tags, cues, downbeats, sets and transitions, history, name decisions, lists.
- A newer version only adds to the collection (new tables, new columns). It does not delete or rewrite anything you have saved. This was also true of every 0.x since 0.2.0.
- Before any change to the collection's structure, the app first keeps a full, verified backup in the `backups` folder, beside the collection.
- The data folder, where the collection lives, does not change within 1.x.
- CrateMind never deletes audio files. It does not move them or write to their tags, unless you ask for it with an action that says so explicitly (today there is no such action).
- Going back to an older version is not supported. An older version may be able to open a collection that a newer one has opened, but this is not a promise.

## Transfer bundles (`.cmexchange`)

- A bundle made by 1.x can be imported into the same or a newer 1.x.
- A bundle from a newer version is refused by the older one with the message «Απαιτείται ενημέρωση του CrateMind …» (CrateMind needs an update …), and your collection stays as it was.
- If the bundle format ever changes, newer versions will still read the old bundles.

## Settings

- The device's settings (`preferences.json`, `desktop-config.json`) and the connection to the AI provider (`llm-settings.json`) carry over to every later 1.x.
- Whatever you have chosen stays. A changed default reaches only an install that has never saved its settings. A setting that is new in a version starts at its default on every install, and when that changes what you hear or see, the release notes say so.
- A setting that no longer exists is ignored; it does not stop the app from starting.

## What is not covered

- Anything the app calls «πειραματικό» (experimental) (for example the VST3 plugins): it may change or go away.
- The exports (M3U8, CSV, Markdown) are for other apps; their format may be improved.
- The web runner and the developer commands.
