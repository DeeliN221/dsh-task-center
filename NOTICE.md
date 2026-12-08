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

### Local changes

This distribution adapts the upstream Host wiring, replaces the upstream board UI entry, and includes changes for audited path migration and task execution. The upstream package manifest is preserved in [`vendor/task-board/upstream-package.json`](vendor/task-board/upstream-package.json). The Apache-2.0 license and attribution for the vendored subsystem apply to its distribution.

## DeepSeek Harness

`dsh-task-center` integrates with DeepSeek Harness (`@deepseek-ai/cordis`,
`@deepseek-ai/dsh-tools`, `@deepseek-ai/dsh-*` client services) via its public
Cordis plugin, tool, web server, system-prompt, slot, and locale interfaces.
