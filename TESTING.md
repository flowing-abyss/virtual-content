# Virtual Content lifecycle checks

Run `npm ci`, `npm run lint`, `npm test`, `npm run coverage` and `npm run build` on a current Node.js LTS release. The build type-checks the plugin and tests, then bundles only the plugin. The test runner uses Vitest, jsdom and obsidian-test-mocks. It needs no running vault.

The tests exercise the plugin's workspace and vault event listeners. They use an in-memory vault, supply the DOM targets normally created by Reading View and CodeMirror, and spy on MarkdownRenderer.render. A render creates a child of a group component. An update that leaves the group unchanged must retain both the element and its component, even if a pending render finishes later.

## Integration check

Use an existing note with a matching rule and an interactive nested view. Avoid editing notes, templates or saved settings. Record the initial workspace and restore it after the check.

1. Choose a non-default nested tab. Capture references to the virtual group, nested view and its component. Trigger ten workspace layout-change events 160 ms apart. Count newly inserted virtual groups with a MutationObserver and compare the references and selected tab afterwards.
2. Repeat in Live Preview. Switch away and back, including a change of mode for the same note. Split the workspace, show the same note with different selections, and resize the panes.
3. Switch files in one pane with a rule lookup still pending. Let the old lookup finish last. Verify that only the new file owns content in that pane and that the active sidebar still has the correct source path.
4. Change one group's content in memory, repeat the same update, then disable its rule. Check that the other group keeps its DOM and selection. Exercise actual file edits only in the in-memory test vault.
5. Check component and listener counts after repeated focus and layout events. Close the test panes and reload the plugin. Verify that old owners, listeners and DOM nodes have been released.

## Local comparison

Obsidian 1.16.2 on macOS, one open Markdown pane, same note and nested tab, ten events per mode. The baseline was commit `964fdcb`. Its production bundle matched the installed bundle byte for byte. Times measure the median elapsed duration of the plugin's asynchronous `_processView` call. They exclude later work scheduled by nested widgets and the browser's paint.

| Mode | Header replacements before | After | Median before | After |
| --- | ---: | ---: | ---: | ---: |
| Reading View | 10 | 0 | 10.80 ms | 0.30 ms |
| Live Preview | 10 | 0 | 12.30 ms | 0.45 ms |

The CLI integration check used Tabbed 2.3.0, core Bases, Agate 0.7.2 and JS Engine 0.4.0. The chart check selected an existing Agate view via a temporary in-memory template substitution. Across 100 layout events and five round trips between tabs, the chart instance, nested tab and JS Engine element retained their identities. Component and listener counts stayed constant. These measurements are local observations, not timing thresholds for CI.
