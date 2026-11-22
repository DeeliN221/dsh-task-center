# Third-party software notices

## `@linxin666/dsh-client-ui-task-board` (`vendor/task-board/`)

The Task Board subsystem under `vendor/task-board/` is absorbed from
`@linxin666/dsh-client-ui-task-board` version `0.4.15`.

- **Upstream package**: `@linxin666/dsh-client-ui-task-board@0.4.15`
- **Upstream repository**: <https://github.com/zhu1090093659/dsh-web.git>
- **License**: Apache License, Version 2.0 (`Apache-2.0`)
- **Full license text path in this repository**: [`vendor/task-board/LICENSE`](vendor/task-board/LICENSE)
- **Packaged metadata path**: [`vendor/task-board/package.json`](vendor/task-board/package.json)

### Upstream Apache-2.0 License Summary

Licensed under the Apache License, Version 2.0 (the "License"); you may not use
the files under `vendor/task-board/` except in compliance with the License. You
may obtain a copy of the License at:

<http://www.apache.org/licenses/LICENSE-2.0>

Unless required by applicable law or agreed to in writing, software distributed
under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
CONDITIONS OF ANY KIND, either express or implied. See `vendor/task-board/LICENSE`
for the specific language governing permissions and limitations under the License,
including Section 4 redistribution obligations (retaining copyright, attribution,
and license notices).

### Bundled Runtime Dependencies of `vendor/task-board`

- `marked` (`^18.0.14`, MIT): bundled in `vendor/task-board/lib/client.js` for
  client-side Markdown rendering inside the Task Board UI.
- `@deepseek-ai/schemastery` (`~3.19.0` at the enclosing root; `^3.19.0` for
  the embedded board, MIT): external configuration schema validation.

The unmodified upstream manifest is retained as
[`vendor/task-board/upstream-package.json`](vendor/task-board/upstream-package.json).
The embedded `package.json` describes this distribution's runtime edges: marked
18.1.1 is already bundled in the unchanged client artifact (its license banner
is retained), and DSH host compatibility remains in `dsh.engines.dsh` and the
owning bundle's `engines.dsh`, rather than an unused Node import of the DSH CLI.
Cordis, dsh-llm and dsh-tools are actual external imports and explicit peers.
The root package owns these peer edges because pnpm does not install a manifest
merely nested under vendor/. No upstream runtime/client code was changed.

## DeepSeek Harness

`dsh-task-center` integrates with DeepSeek Harness (`@deepseek-ai/cordis`,
`@deepseek-ai/dsh-tools`, `@deepseek-ai/dsh-*` client services) via its public
Cordis plugin, tool, web server, system-prompt, slot, and locale interfaces.
