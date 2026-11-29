window.__ModuleLoader__.load({
	id: "@linxin666/dsh-client-ui-task-board",
	factory: (require) => {
		var module = { exports: {} }, exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react"), react_jsx_runtime = require("react/jsx-runtime"), _deepseek_ai_dsh_client_store = require("@deepseek-ai/dsh-client-store"), HOST_NOT_MODIFIED = Symbol("task-board-not-modified");
		/** Reject partial, ambiguous or contradictory row sets before projecting them. */
		function mergeTaskDelta(tasks, value) {
			if (typeof value != "object" || !value || Array.isArray(value)) return;
			let delta = value;
			if (!Array.isArray(delta.changed) || !Array.isArray(delta.removed) || !Array.isArray(delta.order)) return;
			let rows = /* @__PURE__ */ new Map(), rowId = (row) => {
				if (typeof row != "object" || !row || Array.isArray(row)) return;
				let id = row.id;
				return typeof id == "string" && id !== "" ? id : void 0;
			};
			for (let row of tasks) {
				let id = rowId(row);
				if (id === void 0 || rows.has(id)) return;
				rows.set(id, row);
			}
			let changed = /* @__PURE__ */ new Set();
			for (let row of delta.changed) {
				let id = rowId(row);
				if (id === void 0 || changed.has(id)) return;
				changed.add(id), rows.set(id, row);
			}
			let removed = /* @__PURE__ */ new Set();
			for (let id of delta.removed) {
				if (typeof id != "string" || id === "" || removed.has(id) || changed.has(id)) return;
				removed.add(id), rows.delete(id);
			}
			let merged = [];
			for (let id of delta.order) {
				if (typeof id != "string") return;
				let row = rows.get(id);
				if (row === void 0) return;
				rows.delete(id), merged.push(row);
			}
			return rows.size === 0 ? merged : void 0;
		}
		/** Whether a value is a plain JSON value (no undefined, function, symbol, bigint or cycle). */
		function isJsonValue(value, depth) {
			if (depth > 64) return !1;
			if (value === null) return !0;
			switch (typeof value) {
				case "string":
				case "boolean": return !0;
				case "number": return Number.isFinite(value);
				case "undefined": return !0;
				case "object": break;
				default: return !1;
			}
			if (Array.isArray(value)) return value.every((item) => isJsonValue(item, depth + 1));
			let prototype = Object.getPrototypeOf(value);
			return prototype !== Object.prototype && prototype !== null ? !1 : Object.values(value).every((item) => isJsonValue(item, depth + 1));
		}
		/**
		* Validate one extension payload: a pure JSON object whose serialization fits
		* {@link TASK_BOARD_PAYLOAD_LIMIT_BYTES}. Arrays, primitives and non-plain
		* objects are refused; the board never interprets the keys.
		* @param value - candidate payload.
		* @returns whether the value is an acceptable opaque payload.
		*/
		function isTaskBoardExtensionPayload(value) {
			if (typeof value != "object" || !value || Array.isArray(value) || !isJsonValue(value, 0)) return !1;
			try {
				return new TextEncoder().encode(JSON.stringify(value)).length <= 65536;
			} catch {
				return !1;
			}
		}
		/**
		* Normalize a task's whole integrations container: a plain JSON object whose
		* values are each an opaque provider payload within the size limit. A malformed
		* container normalizes to undefined (the field is dropped), and one malformed
		* entry is dropped alone so a single bad provider can never take a card — or
		* another provider's data — with it.
		* @param value - candidate container from the wire, the ledger, or a create input.
		* @returns the cleaned container, or undefined when nothing usable remains.
		*/
		function normalizeTaskIntegrations(value) {
			if (typeof value != "object" || !value || Array.isArray(value)) return;
			let prototype = Object.getPrototypeOf(value);
			if (prototype !== Object.prototype && prototype !== null) return;
			let result = {};
			for (let [key, entry] of Object.entries(value)) key !== "" && isTaskBoardExtensionPayload(entry) && (result[key] = entry);
			return Object.keys(result).length === 0 ? void 0 : result;
		}
		/** Maximum byte length of one attachment (10 MiB). */
		let TASK_ATTACHMENT_MAX_BYTES = 10485760, TASK_ATTACHMENT_TOTAL_MAX_BYTES = 33554432, TASK_ATTACHMENT_IMAGE_MEDIA_TYPES = [
			"image/png",
			"image/jpeg",
			"image/webp",
			"image/gif"
		], SHA256_PATTERN = /^[0-9a-f]{64}$/, MEDIA_TYPE_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/, ATTACHMENT_KEYS = [
			"kind",
			"attachmentId",
			"name",
			"bytes",
			"mediaType",
			"sha256",
			"width",
			"height"
		];
		function isPlainObject(value) {
			return typeof value == "object" && !!value && !Array.isArray(value);
		}
		/** Whether a value is a well-formed positive pixel count. */
		function isPixelCount(value) {
			return typeof value == "number" && Number.isInteger(value) && value > 0;
		}
		/**
		* The canonical display name of an attachment.
		*
		* A name reaches the ledger from two directions: the browser picks it, and an
		* execution prompt reads it. Both make one form mandatory — the name must be
		* a single line without any path part, so it can neither break out of the
		* prompt line nor point at a directory.
		*
		* The canonical form is therefore: the LEAF of whatever path-like text was
		* offered, every control character (a newline included) turned into a space,
		* whitespace runs collapsed into one space, the result trimmed and bounded.
		* An empty result becomes a fixed placeholder.
		*
		* The Host upload path canonicalizes the name BEFORE publishing it, and the
		* wire gate accepts only a name that already IS canonical — so the name the
		* ledger holds and the name the storage holds are the same string.
		* @param value - the offered name.
		* @returns the canonical name.
		*/
		function canonicalAttachmentName(value) {
			let cleaned = ((typeof value == "string" ? value : "").split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
			return cleaned === "" ? "attachment" : cleaned.slice(0, 255);
		}
		/**
		* Whether an unknown value is a well-formed attachment (the STRICT gate: the
		* wire path uses it, so a hand-written payload cannot smuggle an extra field
		* onto the ledger, a path-like name, or an image without its pixel size).
		* @param value - the candidate attachment.
		* @returns whether the value is a usable attachment.
		*/
		function isTaskAttachment(value) {
			if (!isPlainObject(value) || Object.keys(value).some((key) => !ATTACHMENT_KEYS.includes(key)) || value.kind !== "image" && value.kind !== "file" || typeof value.attachmentId != "string") return !1;
			let id = value.attachmentId;
			if (id === "" || id.length > 512 || id.includes("/") || id.includes("\\") || id.includes("..") || typeof value.name != "string" || value.name !== canonicalAttachmentName(value.name) || typeof value.bytes != "number" || !Number.isInteger(value.bytes) || value.bytes < 0 || typeof value.mediaType != "string" || value.mediaType.length > 255 || !MEDIA_TYPE_PATTERN.test(value.mediaType) || value.mediaType !== value.mediaType.toLowerCase() || typeof value.sha256 != "string" || !SHA256_PATTERN.test(value.sha256)) return !1;
			if (value.kind === "image") {
				if (!TASK_ATTACHMENT_IMAGE_MEDIA_TYPES.includes(value.mediaType.toLowerCase()) || !isPixelCount(value.width) || !isPixelCount(value.height)) return !1;
			} else if (value.width !== void 0 || value.height !== void 0) return !1;
			return !0;
		}
		/**
		* Repair one persisted attachment entry: canonicalize its name and keep the
		* fields that are usable. An entry that cannot be repaired — an unknown kind,
		* a malformed identifier, an image without its pixel size — is dropped.
		* @param value - the persisted entry.
		* @returns the repaired attachment, or undefined when it cannot be repaired.
		*/
		function repairAttachment(value) {
			if (!isPlainObject(value) || value.kind !== "image" && value.kind !== "file" || typeof value.attachmentId != "string") return;
			let id = value.attachmentId;
			if (id === "" || id.length > 512 || id.includes("/") || id.includes("\\") || id.includes("..") || typeof value.bytes != "number" || !Number.isInteger(value.bytes) || value.bytes < 0 || typeof value.mediaType != "string" || !MEDIA_TYPE_PATTERN.test(value.mediaType) || typeof value.sha256 != "string" || !SHA256_PATTERN.test(value.sha256)) return;
			let name = canonicalAttachmentName(value.name);
			if (value.kind === "image") return !TASK_ATTACHMENT_IMAGE_MEDIA_TYPES.includes(value.mediaType.toLowerCase()) || !isPixelCount(value.width) || !isPixelCount(value.height) ? void 0 : {
				kind: "image",
				attachmentId: id,
				name,
				bytes: value.bytes,
				mediaType: value.mediaType.toLowerCase(),
				sha256: value.sha256,
				width: value.width,
				height: value.height
			};
			if (value.width === void 0 && value.height === void 0) return {
				kind: "file",
				attachmentId: id,
				name,
				bytes: value.bytes,
				mediaType: value.mediaType.toLowerCase(),
				sha256: value.sha256
			};
		}
		/**
		* Drop the repeated storage identifiers of a list, keeping the FIRST entry of
		* each identifier.
		*
		* The storage is content-addressed, so the same bytes uploaded twice produce
		* the same identifier. A list that carried the identifier twice would render
		* two rows for one object and claim it twice against the card's limits, so the
		* list is deduplicated at the boundary that can produce it.
		* @param attachments - the candidate list.
		* @returns the deduplicated list, in the original order.
		*/
		function dedupeAttachments(attachments) {
			let seen = /* @__PURE__ */ new Set(), unique = [];
			for (let attachment of attachments) seen.has(attachment.attachmentId) || (seen.add(attachment.attachmentId), unique.push(attachment));
			return unique;
		}
		/**
		* Repair a persisted attachment list: canonicalize the names, drop the
		* entries that cannot be repaired, deduplicate the storage identifiers, and
		* cap the count and the byte totals. Returns undefined when nothing usable
		* remains, so the caller clears the field instead of storing an empty list —
		* the same policy the tag and schedule repairs follow.
		* @param value - the persisted value.
		* @returns the repaired list, or undefined when nothing survives.
		*/
		function normalizeAttachments(value) {
			if (!Array.isArray(value)) return;
			let repaired = [], seen = /* @__PURE__ */ new Set(), total = 0;
			for (let entry of value) {
				let attachment = repairAttachment(entry);
				if (attachment !== void 0 && !(attachment.bytes > 10485760) && !(total + attachment.bytes > 33554432) && !seen.has(attachment.attachmentId) && (seen.add(attachment.attachmentId), total += attachment.bytes, repaired.push(attachment), repaired.length >= 8)) break;
			}
			return repaired.length === 0 ? void 0 : repaired;
		}
		/**
		* Repair a persisted rework block: only a non-blank instruction string
		* survives, so a hand-edited ledger loses the block instead of the execution.
		*/
		function normalizeExecutionRework(value) {
			if (typeof value != "object" || !value) return;
			let instructions = value.instructions;
			if (typeof instructions != "string") return;
			let trimmed = instructions.trim();
			return trimmed === "" ? void 0 : { instructions: trimmed };
		}
		/** Every stop reason this build understands; the repair and wire gates share it. */
		let SCHEDULE_STOP_REASONS = [
			"fired",
			"limit",
			"no-target",
			"missed",
			"busy",
			"permission",
			"launch-failed"
		];
		/**
		* The rule's total run budget: one for a one-shot, the stored cap for a
		* recurring rule, and undefined when the rule is unlimited.
		* @param rule - the schedule rule.
		* @returns the budget, or undefined for an uncapped rule.
		*/
		function scheduleRunBudget(rule) {
			return rule.mode === "once" ? 1 : rule.maxRuns;
		}
		/**
		* Repair a persisted tag list: keep the well-formed entries, trim, drop
		* blanks and repeats, cap the count, and collapse a blank prompt line to
		* "display-only". Returns undefined when nothing usable remains, so the caller
		* clears the field instead of storing an empty array.
		*/
		function normalizeTags(value) {
			if (!Array.isArray(value)) return;
			let tags = [], seen = /* @__PURE__ */ new Set();
			for (let entry of value) {
				if (typeof entry != "object" || !entry || Array.isArray(entry)) continue;
				let row = entry;
				if (typeof row.name != "string") continue;
				let name = row.name.trim();
				if (name === "" || name.length > 32 || seen.has(name)) continue;
				let raw = typeof row.promptPrefix == "string" ? row.promptPrefix.trim() : "", promptPrefix = raw === "" ? void 0 : raw.slice(0, 200);
				if (seen.add(name), tags.push(promptPrefix === void 0 ? { name } : {
					name,
					promptPrefix
				}), tags.length >= 8) break;
			}
			return tags.length === 0 ? void 0 : tags;
		}
		/**
		* Stable palette slot (0..5) for a tag name. The same label always lands on the
		* same tone, so a badge needs no stored colour and two tasks sharing a label
		* cannot disagree about it.
		*/
		function tagTone(name) {
			let hash = 0;
			for (let char of name) hash = hash * 31 + (char.codePointAt(0) ?? 0) >>> 0;
			return hash % 6;
		}
		/**
		* Union of the labels already carried by `tasks`, first occurrence wins (the
		* oldest task's hint is the one offered). Feeds the editor's name datalist and
		* the board's tag filter, so a label defined once can be reused everywhere.
		*/
		function collectKnownTags(tasks) {
			let known = [], seen = /* @__PURE__ */ new Set();
			for (let task of tasks) for (let tag of task.tags ?? []) seen.has(tag.name) || (seen.add(tag.name), known.push(tag));
			return known;
		}
		/**
		* Statuses a task may be archived from: every status but `running`, whose
		* execution the runner still owns until it settles. A settled-only gate made
		* the duplicate-and-archive flow a silent no-op for scheduled tasks, which
		* return to `todo` after every successful run (issue #1447).
		*/
		let ARCHIVABLE_STATUSES = [
			"backlog",
			"todo",
			"done",
			"failed"
		], TASK_PERMISSIONS = [
			"read-only",
			"workspace-write",
			"danger-full-access"
		];
		/** Whether an unknown value is a known permission preset id. */
		function isTaskPermission(value) {
			return typeof value == "string" && TASK_PERMISSIONS.includes(value);
		}
		/** The five kanban columns, in display order. */
		let COLUMNS = [
			{
				status: "backlog",
				label: "待规划"
			},
			{
				status: "todo",
				label: "待办"
			},
			{
				status: "running",
				label: "进行中"
			},
			{
				status: "done",
				label: "已完成"
			},
			{
				status: "failed",
				label: "已失败"
			}
		], MANUAL_STATUSES = [
			"backlog",
			"todo",
			"running",
			"done",
			"failed"
		], ALL_STATUSES = [
			"backlog",
			"todo",
			"running",
			"done",
			"failed"
		];
		/** Brand an unknown string as a status; undefined when it is not one. */
		function isTaskStatus(value) {
			return typeof value == "string" && ALL_STATUSES.includes(value);
		}
		/**
		* Whether the manual move `from` -> `to` is a legal *column* change: any
		* column, and never the one the card already shows.
		*
		* Whether the card may be moved at all is a separate question. The lock an
		* executing card carries belongs to its open execution, never to the column
		* text, so it is {@link canMoveTask} — not this predicate — that expresses it.
		*/
		function canMoveManually(from, to) {
			return from !== to && MANUAL_STATUSES.includes(to);
		}
		/**
		* Whether the board may move `task` to `to` by hand: the card is on-board,
		* holds no open execution, and the target is a legal column change. The ledger,
		* the detail view's status buttons and the board's drop handler all decide
		* through this one predicate, so no two surfaces can disagree about a card.
		*/
		function canMoveTask(task, to) {
			return task.archivedAt === void 0 && !hasOpenExecution(task) && canMoveManually(task.status, to);
		}
		/**
		* Whether the task still has an execution the runner has not settled. This —
		* not the `running` column — is what "the runner owns this card" means: a card
		* parked in `running` by hand has no session and stays fully movable.
		*/
		function hasOpenExecution(task) {
			return task.executions.some((execution) => execution.endedAt === void 0);
		}
		/** Normalize one optional execution-target string: trim; blank collapses to undefined. */
		function normalizeTargetId(value) {
			let trimmed = value?.trim();
			return trimmed === void 0 || trimmed === "" ? void 0 : trimmed;
		}
		/**
		* Build the persisted freeze snapshot from a sanitized input, stamping the
		* freeze instant (shared by the create and update use cases).
		*/
		function freezeOf(input, now) {
			return {
				goal: input.goal,
				progress: input.progress,
				next: input.next,
				frozenAt: now,
				...input.redacted === !0 ? { redacted: !0 } : {},
				...input.frozenBy === void 0 || input.frozenBy === "" ? {} : { frozenBy: input.frozenBy }
			};
		}
		/** Create a task from user input. */
		function createTask(input, now, id) {
			let tags = normalizeTags(input.tags), integrations = normalizeTaskIntegrations(input.integrations), attachments = normalizeAttachments(input.attachments);
			return {
				id,
				title: input.title.trim(),
				description: input.description.trim(),
				prompt: input.prompt.trim(),
				parentId: normalizeTargetId(input.parentId),
				status: input.status ?? "todo",
				createdAt: now,
				updatedAt: now,
				executions: [],
				workspaceId: normalizeTargetId(input.workspaceId),
				mode: normalizeTargetId(input.mode),
				permission: isTaskPermission(input.permission) ? input.permission : void 0,
				model: normalizeTargetId(input.model),
				reasoningEffort: normalizeTargetId(input.reasoningEffort),
				reuseSession: input.reuseSession === !0 || void 0,
				goalRun: input.goalRun === !0 || void 0,
				skipVerification: input.skipVerification === !0 || void 0,
				...input.freeze === void 0 ? {} : { freeze: freezeOf(input.freeze, now) },
				...input.handover === void 0 ? {} : { handover: {
					...input.handover,
					bundledAt: now
				} },
				...tags === void 0 ? {} : { tags },
				...integrations === void 0 ? {} : { integrations },
				...attachments === void 0 ? {} : { attachments },
				...input.hidden === !0 ? { hidden: !0 } : {}
			};
		}
		/** Clone a task with an updated status and a fresh updatedAt. */
		function withStatus(task, status, now) {
			return {
				...task,
				status,
				updatedAt: now
			};
		}
		/** Every field a schedule patch may carry; the rest of the rule is carried over. */
		let SCHEDULE_PATCH_KEYS = [
			"enabled",
			"mode",
			"cron",
			"at",
			"timeZone",
			"nextRunAt",
			"lastTriggeredAt",
			"runCount",
			"maxRuns",
			"endedAt",
			"endedReason",
			"skippedAt",
			"skippedReason"
		];
		/**
		* Merge a schedule patch into a task's schedule rule (creating it when
		* absent), with a fresh updatedAt. Keys present in the patch overwrite the
		* current value — including explicit `undefined`, which clears a field (used
		* to disarm `nextRunAt` or to drop an ended/skip record); absent keys keep
		* their current value.
		*/
		function withSchedule(task, patch, now) {
			let schedule = task.schedule === void 0 ? {
				enabled: !1,
				mode: "cron",
				nextRunAt: void 0,
				lastTriggeredAt: void 0,
				runCount: 0
			} : { ...task.schedule }, fields = schedule, next = patch;
			for (let key of SCHEDULE_PATCH_KEYS) key in patch && (next[key] === void 0 ? delete fields[key] : fields[key] = next[key]);
			return schedule.enabled !== !0 && (schedule.enabled = !1), schedule.mode !== "once" && (schedule.mode = "cron"), (!Number.isFinite(schedule.runCount) || schedule.runCount < 0) && (schedule.runCount = 0), {
				...task,
				updatedAt: now,
				schedule
			};
		}
		/** A settled-execution summary string for the detail view. */
		function executionLabel(execution) {
			return execution.result === "succeeded" ? "succeeded" : execution.result === "failed" ? "failed" : execution.result === "cancelled" ? "cancelled" : "running";
		}
		/**
		* Clamp a configured depth into the supported range. Anything unusable
		* (absent, non-numeric, not finite) falls back to the default, so a bad
		* configuration narrows the tree instead of lifting the guard.
		*/
		function normalizeSubtaskDepth(value) {
			if (typeof value != "number" || !Number.isFinite(value)) return 1;
			let depth = Math.trunc(value);
			return depth < 1 ? 1 : depth > 3 ? 3 : depth;
		}
		/** Whether an unknown value is a settled execution outcome. */
		function isExecutionOutcome(value) {
			return value === "succeeded" || value === "failed" || value === "cancelled";
		}
		/** Build the reusable index for a task list (ledger order preserved). */
		function buildLineageIndex(tasks) {
			let byId = /* @__PURE__ */ new Map(), childrenByParent = /* @__PURE__ */ new Map();
			for (let task of tasks) {
				if (byId.set(task.id, task), task.parentId === void 0) continue;
				let siblings = childrenByParent.get(task.parentId);
				siblings === void 0 ? childrenByParent.set(task.parentId, [task]) : siblings.push(task);
			}
			return {
				byId,
				childrenByParent
			};
		}
		function indexOf(tasks) {
			return new Map(tasks.map((task) => [task.id, task]));
		}
		/**
		* Nearest-first ancestor chain of a task. The walk is cycle-safe and bounded
		* by the ledger size rather than by the deployment maximum: a chain stored
		* under a larger limit survives that limit being lowered, and restore and
		* inheritance must still see all of it.
		*/
		function ancestorChain(tasks, task, lineage) {
			let index = lineage?.byId ?? indexOf(tasks), chain = [], seen = /* @__PURE__ */ new Set([task.id]), current = task.parentId === void 0 ? void 0 : index.get(task.parentId);
			for (; current !== void 0 && chain.length < tasks.length && !seen.has(current.id);) seen.add(current.id), chain.push(current), current = current.parentId === void 0 ? void 0 : index.get(current.parentId);
			return chain;
		}
		/** Root-to-task depth: a root task is 0, its subtask 1, and so on. */
		function taskDepth(tasks, id, lineage) {
			let task = (lineage?.byId ?? indexOf(tasks)).get(id);
			return task === void 0 ? 0 : ancestorChain(tasks, task, lineage).length;
		}
		/** Direct subtasks of a task, in ledger order. */
		function directSubtasks(tasks, id, lineage) {
			return lineage === void 0 ? tasks.filter((task) => task.parentId === id) : [...lineage.childrenByParent.get(id) ?? []];
		}
		/**
		* Descendants of a task in breadth-first order, bounded by maxSubtaskDepth
		* total depth. The visited set keeps a malformed ledger from looping.
		*/
		function descendantTasks(tasks, id, maxSubtaskDepth, lineage) {
			let visited = /* @__PURE__ */ new Set([id]), found = [], frontier = [id];
			for (let depth = 1; depth <= maxSubtaskDepth && frontier.length > 0; depth += 1) {
				let next = [];
				for (let parentId of frontier) {
					let children = lineage === void 0 ? tasks.filter((task) => task.parentId === parentId) : lineage.childrenByParent.get(parentId) ?? [];
					for (let task of children) visited.has(task.id) || (visited.add(task.id), found.push(task), next.push(task.id));
				}
				frontier = next;
			}
			return found;
		}
		/**
		* Height of a task's own subtree (0 for a leaf), bounded by the hard maximum.
		* The visited set makes the walk terminate on a cyclic hand-edited ledger
		* instead of recursing until the stack overflows.
		*/
		function subtreeHeight(tasks, id, visited = /* @__PURE__ */ new Set(), lineage) {
			if (visited.has(id)) return 0;
			let seen = /* @__PURE__ */ new Set([...visited, id]), children = directSubtasks(tasks, id, lineage);
			if (children.length === 0) return 0;
			let height = 0;
			for (let child of children) height = Math.max(height, 1 + subtreeHeight(tasks, child.id, seen, lineage));
			return Math.min(height, 3);
		}
		/**
		* Whether childId may be attached under parentId. A null parent detaches and
		* is always allowed for a known task. Otherwise the link must name an
		* on-board task that is neither the child itself nor one of its descendants,
		* and the resulting depth (parent depth + 1 + the child own subtree height)
		* must stay within maxSubtaskDepth.
		*/
		function checkParentLink(tasks, childId, parentId, maxSubtaskDepth, lineage) {
			if ((lineage === void 0 ? tasks.find((task) => task.id === childId) : lineage.byId.get(childId)) === void 0) return {
				ok: !1,
				reason: "unknown-task"
			};
			if (parentId === null || parentId === "") return { ok: !0 };
			if (parentId === childId) return {
				ok: !1,
				reason: "self-parent"
			};
			let parent = lineage === void 0 ? tasks.find((task) => task.id === parentId) : lineage.byId.get(parentId);
			return parent === void 0 ? {
				ok: !1,
				reason: "unknown-parent"
			} : parent.archivedAt === void 0 ? descendantTasks(tasks, childId, 3, lineage).some((task) => task.id === parentId) ? {
				ok: !1,
				reason: "cycle"
			} : taskDepth(tasks, parentId, lineage) + 1 + subtreeHeight(tasks, childId, /* @__PURE__ */ new Set(), lineage) > maxSubtaskDepth ? {
				ok: !1,
				reason: "depth-exceeded"
			} : { ok: !0 } : {
				ok: !1,
				reason: "archived-parent"
			};
		}
		/**
		* Whether a card still has work outstanding: anything outside the `done`
		* column. It keys on the column alone, so it covers both a subtask that ran
		* and one an operator moved to done by hand.
		*/
		function isOutstanding(task) {
			return task.status !== "done";
		}
		/**
		* Whether a card belongs to a run's dispatch set: the card the request named,
		* or a card whose work is still outstanding. Kept for the browser's subtask
		* preview; the Host run itself opens the clicked card alone
		* ({@link cascadeTargets}).
		* @param task - the candidate card.
		* @param rootId - the task the run request named.
		* @returns false when this card is finished and left alone.
		*/
		function joinsCascadeRun(task, rootId) {
			return task.id === rootId || isOutstanding(task);
		}
		/**
		* The permission a task would actually run under: its handover bundle's pin
		* wins over the plain pin field, exactly as the runner resolves it.
		*/
		function effectiveTaskPermission(task) {
			return task.handover?.permission ?? task.permission;
		}
		// src/core/use-cases/task-archive.ts
		/**
		* Archive/restore task use case: move a task off the main board and back,
		* whatever its status but running. The task keeps its status, execution
		* history, and transcript references, while archiving disarms any schedule so
		* it cannot create more execution records until the user restores and
		* re-enables it.
		*
		* Subtask trees move as a unit: archiving takes the whole subtree (an on-board
		* subtask under an archived parent would be unreachable from its parent) and
		* refuses the whole group while any member is running. Restoring brings the
		* task, its ancestors and its subtree back together.
		*/
		/** The archive/restore id set: the task, its subtree, and (for restore) its ancestors. */
		function groupIds(tasks, id, maxSubtaskDepth, withAncestors) {
			let target = tasks.find((task) => task.id === id), ids = /* @__PURE__ */ new Set([id]);
			for (let task of descendantTasks(tasks, id, normalizeSubtaskDepth(maxSubtaskDepth))) ids.add(task.id);
			if (withAncestors && target !== void 0) for (let ancestor of ancestorChain(tasks, target)) ids.add(ancestor.id);
			return ids;
		}
		/**
		* Archive one task and its subtasks: only a running member keeps the group on
		* the board (its runner still owns its lifecycle until the execution settles);
		* any other status can be archived. Archiving disarms schedules; an
		* already-archived task is a no-op.
		*/
		function applyArchiveTask(tasks, id, now, maxSubtaskDepth = 1) {
			let target = tasks.find((task) => task.id === id);
			if (target === void 0 || target.archivedAt !== void 0) return {
				tasks,
				archived: !1
			};
			let ids = groupIds(tasks, id, maxSubtaskDepth, !1);
			if (tasks.some((task) => ids.has(task.id) && !ARCHIVABLE_STATUSES.includes(task.status))) return {
				tasks,
				archived: !1
			};
			let applied = !1;
			return {
				tasks: tasks.map((task) => {
					if (!ids.has(task.id) || task.archivedAt !== void 0) return task;
					applied = !0;
					let schedule = task.schedule === void 0 ? void 0 : {
						...task.schedule,
						enabled: !1,
						nextRunAt: void 0
					};
					return {
						...task,
						...schedule === void 0 ? {} : { schedule },
						archivedAt: now,
						updatedAt: now
					};
				}),
				archived: applied
			};
		}
		/**
		* Restore one task back onto the main board, together with its ancestors (an
		* on-board subtask must not point at an archived parent) and its subtasks.
		*/
		function applyRestoreTask(tasks, id, now, maxSubtaskDepth = 1) {
			let target = tasks.find((task) => task.id === id);
			if (target === void 0 || target.archivedAt === void 0) return {
				tasks,
				archived: !1
			};
			let ids = groupIds(tasks, id, maxSubtaskDepth, !0), applied = !1;
			return {
				tasks: tasks.map((task) => {
					if (!ids.has(task.id) || task.archivedAt === void 0) return task;
					applied = !0;
					let { archivedAt: _archived, ...rest } = task;
					return {
						...rest,
						updatedAt: now
					};
				}),
				archived: applied
			};
		}
		// src/core/schedule.ts
		/** Inclusive ranges per field, in cron order. */
		let FIELD_RANGES = [
			[0, 59],
			[0, 23],
			[1, 31],
			[1, 12],
			[0, 7]
		], IANA_ZONE = /^[A-Za-z][A-Za-z0-9_+.-]*(?:\/[A-Za-z0-9_+.-]+)+$/, FORMATTERS = /* @__PURE__ */ new Map();
		function zoneFormatter(timeZone) {
			let formatter = FORMATTERS.get(timeZone);
			return formatter === void 0 && (formatter = new Intl.DateTimeFormat("en-US", {
				timeZone,
				hourCycle: "h23",
				year: "numeric",
				month: "2-digit",
				day: "2-digit",
				hour: "2-digit",
				minute: "2-digit"
			}), FORMATTERS.set(timeZone, formatter)), formatter;
		}
		/**
		* The wall-clock reading of one instant in an explicit zone. Reading through
		* Intl (rather than the process `Date` accessors) is what makes the result
		* independent of the Host's own TZ.
		* @param timeZone - explicit IANA zone.
		* @param epochMs - instant to read.
		* @returns the zone-local calendar and clock fields.
		*/
		function partsInZone(timeZone, epochMs) {
			let fields = {};
			for (let part of zoneFormatter(timeZone).formatToParts(new Date(epochMs))) part.type !== "literal" && (fields[part.type] = part.value);
			return {
				year: Number(fields.year),
				month: Number(fields.month),
				day: Number(fields.day),
				hour: Number(fields.hour),
				minute: Number(fields.minute)
			};
		}
		/** The zone's UTC offset in effect at one instant, in milliseconds. */
		function offsetAt(timeZone, epochMs) {
			let parts = partsInZone(timeZone, epochMs);
			return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - epochMs;
		}
		/**
		* Resolve a wall clock in an explicit zone to its instant.
		*
		* The offset is probed a day either side of the naive guess so both DST
		* transitions are covered, then every candidate offset whose inverse maps back
		* to the requested wall clock is kept. No survivor means the wall clock does
		* not exist (a spring-forward gap); several means it is ambiguous (a fall-back
		* overlap), and the earliest instant wins so the repeated clock is taken once.
		* @param timeZone - explicit IANA zone.
		* @param year - full calendar year.
		* @param month - 1-12.
		* @param day - day of month.
		* @param hour - 0-23.
		* @param minute - 0-59.
		* @returns the instant in ms epoch, or undefined when the wall clock is skipped.
		*/
		function zonedEpoch(timeZone, year, month, day, hour, minute) {
			let naive = Date.UTC(year, month - 1, day, hour, minute), offsets = /* @__PURE__ */ new Set([
				offsetAt(timeZone, naive - 864e5),
				offsetAt(timeZone, naive),
				offsetAt(timeZone, naive + 864e5)
			]), earliest;
			for (let offset of offsets) {
				let candidate = naive - offset, parts = partsInZone(timeZone, candidate);
				parts.year === year && parts.month === month && parts.day === day && parts.hour === hour && parts.minute === minute && (earliest === void 0 || candidate < earliest) && (earliest = candidate);
			}
			return earliest;
		}
		/**
		* The Host process's IANA zone, used for schedules that store no zone of their
		* own (a ledger written before zones were persisted).
		* @returns a zone name Intl accepts, never empty.
		*/
		function resolveHostTimeZone() {
			try {
				let zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
				return typeof zone == "string" && zone !== "" ? zone : "UTC";
			} catch {
				return "UTC";
			}
		}
		/**
		* Whether a value names a zone this runtime can actually resolve. A stored
		* zone is trusted only after it round-trips through Intl, so a typo or a zone
		* that this ICU build does not know can never arm a schedule.
		* @param value - candidate zone name.
		* @returns true when the name is usable.
		*/
		function isValidTimeZone(value) {
			if (value.trim() !== value || value === "" || value !== "UTC" && !IANA_ZONE.test(value)) return !1;
			try {
				return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone !== void 0;
			} catch {
				return !1;
			}
		}
		/**
		* Parse a 5-field cron expression.
		* @returns the match sets, or null when the expression is invalid.
		*/
		function parseCron(expr) {
			let fields = expr.trim().split(/\s+/);
			if (fields.length !== 5) return null;
			let sets = [];
			for (let index = 0; index < 5; index++) {
				let [min, max] = FIELD_RANGES[index], set = /* @__PURE__ */ new Set();
				if (!parseField(fields[index], min, max, set)) return null;
				sets.push(set);
			}
			let weekdays = /* @__PURE__ */ new Set();
			for (let day of sets[4]) weekdays.add(day === 7 ? 0 : day);
			return {
				minutes: sets[0],
				hours: sets[1],
				days: sets[2],
				months: sets[3],
				weekdays,
				dayStarred: fields[2].startsWith("*"),
				weekdayStarred: fields[4].startsWith("*")
			};
		}
		/** Whether the expression parses. */
		function isValidCron(expr) {
			return parseCron(expr) !== null;
		}
		/**
		* Compute the next matching instant after `fromMs` strictly greater than it,
		* interpreting the expression's wall clock in `timeZone` (the Host zone when
		* omitted). Returns the ms epoch of the matching minute's start, or undefined
		* when the calendar constraint can never match (for example `0 0 30 2 *`).
		* The five-year horizon includes a full leap cycle, so a valid February 29
		* schedule remains reachable from every non-leap year.
		*
		* Walks candidate year/month/day/hour/minute values straight from the parsed
		* field sets instead of scanning every minute: a sparse expression such as
		* `0 0 29 2 *` used to iterate ~1.5M wall-clock minutes before reaching the
		* next leap day. A candidate wall clock that the zone skips (spring-forward
		* gap) is passed over, which is what makes the gap semantics fall out of the
		* candidate walk rather than needing a separate rule.
		* @param expr - 5-field cron expression.
		* @param fromMs - exclusive lower bound, ms epoch.
		* @param timeZone - explicit IANA zone; defaults to the Host zone.
		* @returns the next trigger instant, or undefined when unreachable.
		*/
		function nextRunAtMs(expr, fromMs, timeZone) {
			let schedule = parseCron(expr);
			if (schedule === null || !hasPossibleCalendarDay(schedule)) return;
			let zone = timeZone ?? resolveHostTimeZone(), start = partsInZone(zone, fromMs), limitMs = fromMs + 158112e6, sortedMinutes = [...schedule.minutes].sort((a, b) => a - b), sortedHours = [...schedule.hours].sort((a, b) => a - b), sortedMonths = [...schedule.months].sort((a, b) => a - b), year = start.year, month = start.month, day = start.day, hour = start.hour, minute = start.minute + 1;
			for (; Date.UTC(year, month - 1, 1) <= limitMs + 864e5;) {
				for (let candidateMonth of sortedMonths) {
					if (candidateMonth < month) continue;
					let daysInMonth = new Date(Date.UTC(year, candidateMonth, 0)).getUTCDate(), dayStart = candidateMonth === month ? day : 1;
					for (let candidateDay = dayStart; candidateDay <= daysInMonth; candidateDay += 1) {
						if (!dayCandidate(schedule, year, candidateMonth, candidateDay)) continue;
						let hourStart = candidateMonth === month && candidateDay === day ? hour : 0;
						for (let candidateHour of sortedHours) {
							if (candidateHour < hourStart) continue;
							let minuteStart = candidateMonth === month && candidateDay === day && candidateHour === hour ? minute : 0;
							for (let candidateMinute of sortedMinutes) {
								if (candidateMinute < minuteStart) continue;
								let time = zonedEpoch(zone, year, candidateMonth, candidateDay, candidateHour, candidateMinute);
								if (time !== void 0 && !(time <= fromMs)) return time > limitMs ? void 0 : time;
							}
						}
					}
				}
				year += 1, month = 1, day = 1, hour = 0, minute = 0;
			}
		}
		/**
		* The Vixie day gate shared by the candidate walk. Both fields restricted is
		* OR; any other combination is AND, because a starred field matches every
		* value and so cannot widen the result.
		*/
		function dayCandidate(schedule, year, month, day) {
			let dayMatches = schedule.days.has(day), weekdayMatches = schedule.weekdays.has(new Date(Date.UTC(year, month - 1, day)).getUTCDay());
			return !schedule.dayStarred && !schedule.weekdayStarred ? dayMatches || weekdayMatches : dayMatches && weekdayMatches;
		}
		/** Reject impossible month/day pairs without spending the multi-year scan. */
		function hasPossibleCalendarDay(schedule) {
			if (schedule.dayStarred || !schedule.weekdayStarred) return !0;
			let maximumDay = /* @__PURE__ */ new Map([
				[1, 31],
				[2, 29],
				[3, 31],
				[4, 30],
				[5, 31],
				[6, 30],
				[7, 31],
				[8, 31],
				[9, 30],
				[10, 31],
				[11, 30],
				[12, 31]
			]);
			for (let month of schedule.months) {
				let maximum = maximumDay.get(month) ?? 0;
				if ([...schedule.days].some((day) => day <= maximum)) return !0;
			}
			return !1;
		}
		/** Parse one comma-list field into the match set. */
		function parseField(field, min, max, out) {
			if (field === "*") {
				for (let value = min; value <= max; value++) out.add(value);
				return !0;
			}
			for (let part of field.split(",")) {
				if (part === "") return !1;
				let [range, stepRaw] = part.split("/"), low, high;
				if (range === "*") low = min, high = max;
				else if (range.includes("-")) {
					let [a, b] = range.split("-");
					if (a === "" || b === "" || !isDigits(a) || !isDigits(b)) return !1;
					low = Number(a), high = Number(b);
				} else if (isDigits(range)) low = Number(range), high = stepRaw === void 0 ? low : max;
				else return !1;
				if (low < min || high > max || low > high) return !1;
				let step = stepRaw === void 0 ? 1 : isDigits(stepRaw) ? Number(stepRaw) : NaN;
				if (!Number.isInteger(step) || step < 1) return !1;
				for (let value = low; value <= high; value += step) out.add(value);
			}
			return !0;
		}
		function isDigits(value) {
			return /^\d+$/.test(value);
		}
		// src/core/card-defaults.ts
		/** Trim one optional target: blank text means "not set", like every stored pin. */
		function textOf(value) {
			return value?.trim() ?? "";
		}
		/**
		* Resolve the execution targets a new card starts from.
		* @param defaults - the board's configured new-card defaults, if any.
		* @param source - the card this one is created from (a duplicate or a parent), if any.
		* @param picked - what the caller chose explicitly; a non-blank value wins.
		* @returns the four targets, blank where nothing supplies a value.
		*/
		function resolveCardTargets(defaults, source, picked) {
			let defaultMode = textOf(defaults?.mode), defaultPermission = textOf(defaults?.permission), defaultModel = textOf(defaults?.model), defaultEffort = defaultModel === "" ? "" : textOf(defaults?.reasoningEffort), chosen = {
				mode: textOf(picked?.mode),
				permission: textOf(picked?.permission),
				model: textOf(picked?.model),
				reasoningEffort: textOf(picked?.reasoningEffort)
			}, copied = source === void 0 ? void 0 : {
				mode: textOf(source.task.mode),
				permission: textOf(source.task.permission),
				model: textOf(source.task.model),
				reasoningEffort: textOf(source.task.reasoningEffort)
			}, inherited = (key) => {
				let fallback = key === "mode" ? defaultMode : key === "model" ? defaultModel : defaultPermission;
				return copied === void 0 || key === "permission" && source?.kind === "parent" || copied[key] === "" ? fallback : copied[key];
			}, mode = chosen.mode === "" ? inherited("mode") : chosen.mode, permission = chosen.permission === "" ? inherited("permission") : chosen.permission, model = chosen.model === "" ? inherited("model") : chosen.model, reasoningEffort = chosen.reasoningEffort;
			if (reasoningEffort === "" && chosen.model === "") {
				let sourced = copied === void 0 ? "" : copied.reasoningEffort;
				reasoningEffort = sourced === "" ? model !== "" && model === defaultModel ? defaultEffort : "" : sourced;
			}
			return {
				mode,
				permission,
				model,
				reasoningEffort
			};
		}
		// src/core/use-cases/task-create.ts
		/**
		* Create-task use case: mint a new task from user input, rejecting a blank
		* title and any parent link the lineage gate refuses. Pure ledger transition
		* (no persistence or notify - the controller orchestrates those), so it is
		* unit-testable without any runtime face.
		*/
		/**
		* Apply a create against the current ledger. Returns the new task and the
		* appended ledger, or the unchanged ledger when the title is blank or the
		* requested parent link is refused.
		*
		* The execution targets resolve through {@link resolveCardTargets}: what the
		* caller sent wins, then the parent's own pins, then - only when the caller
		* opted in with `applyCardDefaults` - the deployment's configured new-card
		* defaults. Without the flag the resolution sees no defaults at all, which is
		* exactly the inline parent inheritance this path has always applied. The
		* workspace is not part of that resolution: a subtask still takes the parent's
		* workspace, and the defaults never name one.
		* @param tasks - current ledger.
		* @param input - raw user input (title/description/prompt + optional schedule/parent).
		* @param now - clock instant (ms epoch).
		* @param id - minted task id.
		* @param maxSubtaskDepth - deployment subtask depth limit.
		* @param hostTimeZone - zone a rule that stores no zone of its own follows.
		* @param cardDefaults - the deployment's new-card defaults, read live at creation.
		*/
		function applyCreateTask(tasks, input, now, id, maxSubtaskDepth = 1, hostTimeZone = resolveHostTimeZone(), cardDefaults) {
			if (input.title.trim() === "") return {
				task: void 0,
				tasks,
				error: "title is required"
			};
			let limit = normalizeSubtaskDepth(maxSubtaskDepth), parent;
			if (input.parentId !== void 0) {
				if (parent = tasks.find((task) => task.id === input.parentId), parent === void 0) return {
					task: void 0,
					tasks,
					error: "parent task not found"
				};
				if (parent.archivedAt !== void 0) return {
					task: void 0,
					tasks,
					error: "parent task is archived"
				};
				if (taskDepth(tasks, parent.id) + 1 > limit) return {
					task: void 0,
					tasks,
					error: `subtask depth limit (${limit}) exceeded`
				};
			}
			let seed = resolveCardTargets(input.applyCardDefaults === !0 ? cardDefaults : void 0, parent === void 0 ? void 0 : {
				kind: "parent",
				task: parent
			}, {
				mode: input.mode,
				permission: input.permission,
				model: input.model,
				reasoningEffort: input.reasoningEffort
			}), task = createTask({
				...input,
				workspaceId: input.workspaceId ?? parent?.workspaceId,
				mode: seed.mode,
				permission: isTaskPermission(seed.permission) ? seed.permission : void 0,
				model: seed.model,
				reasoningEffort: seed.reasoningEffort
			}, now, id), requested = input.schedule;
			if (requested?.enabled === !0) {
				let requestedZone = requested.timeZone;
				if (requestedZone !== void 0 && !isValidTimeZone(requestedZone)) return {
					task: void 0,
					tasks,
					error: "invalid schedule time zone"
				};
				if (requested.mode === "once") {
					let at = requested.at;
					if (at === void 0 || !Number.isInteger(at) || at <= now) return {
						task: void 0,
						tasks,
						error: "invalid schedule instant"
					};
					task = withSchedule(task, {
						enabled: !0,
						mode: "once",
						at,
						timeZone: requestedZone,
						nextRunAt: at,
						runCount: 0
					}, now);
				} else {
					let cron = (requested.cron ?? "").trim();
					if (cron !== "" && isValidCron(cron)) {
						let maxRuns = requested.maxRuns;
						if (maxRuns !== void 0 && (!Number.isInteger(maxRuns) || maxRuns < 1)) return {
							task: void 0,
							tasks,
							error: "invalid schedule run cap"
						};
						let nextRunAt = nextRunAtMs(cron, now, requestedZone ?? hostTimeZone);
						nextRunAt !== void 0 && (task = withSchedule(task, {
							enabled: !0,
							mode: "cron",
							cron,
							maxRuns,
							timeZone: requestedZone,
							nextRunAt,
							runCount: 0
						}, now));
					}
				}
			}
			return {
				task,
				tasks: [...tasks, task]
			};
		}
		// src/core/use-cases/task-delete.ts
		/**
		* Apply a delete across the ledger. The selection (a task id) is cleared when
		* it matches the removed task, so the UI never lingers on a vanished detail.
		* @param tasks - current ledger.
		* @param selectedTaskId - the currently selected task id (may be undefined).
		* @param id - the task to remove.
		*/
		function applyDeleteTask(tasks, selectedTaskId, id) {
			return tasks.some((task) => task.parentId === id) ? {
				tasks,
				selectionCleared: !1,
				blocked: !0
			} : {
				tasks: tasks.filter((task) => task.id !== id),
				selectionCleared: selectedTaskId === id,
				blocked: !1
			};
		}
		// src/core/use-cases/task-schedule.ts
		/**
		* Schedule use cases: arm/disarm a task's scheduling rule, and record what a
		* due occurrence did to it. Pure ledger transitions (no persistence or notify
		* — the controller orchestrates those). Validation and next-run computation
		* live here, sharing the core cron parser (schedule.ts) and the withSchedule
		* transition.
		*
		* A rule is either a recurring cron rule or a single planned instant, and
		* either kind may be capped by a run budget. The counter (`runCount`) moves
		* only when the Host actually opened an execution; a skipped occurrence
		* (busy, unconfirmed permission, missed instant, unreachable plan) moves the
		* rule without consuming its budget.
		*/
		/**
		* Set an on-board task's scheduling rule. An unknown or archived task, an
		* unusable zone, a blank or invalid cron, a one-shot with no usable instant,
		* a one-shot armed in the past, and a run cap that is not a positive integer
		* are all rejected (state untouched). An enabled rule computes its next run
		* instant immediately — a one-shot's next instant IS its planned instant — and
		* a disabled rule carries none.
		*
		* Arming a rule that was not enabled, or switching its kind, starts a fresh
		* budget: the run counter and any previous stop/skip record are cleared. Edits
		* to a live rule (expression, zone, cap) keep the consumed count, so an
		* already-spent budget can never silently reset and overrun.
		* @param tasks - current ledger.
		* @param id - the task to schedule.
		* @param patch - rule fields to change (absent fields keep their current value).
		* @param now - clock instant (ms epoch).
		* @param hostTimeZone - zone a rule with no stored zone follows.
		*/
		function applySetSchedule(tasks, id, patch, now, hostTimeZone) {
			let task = tasks.find((candidate) => candidate.id === id);
			if (task === void 0 || task.archivedAt !== void 0) return {
				tasks,
				applied: !1
			};
			let current = task.schedule, mode = patch.mode ?? current?.mode ?? "cron", timeZone = patch.timeZone === void 0 ? current?.timeZone : patch.timeZone ?? void 0;
			if (timeZone !== void 0 && !isValidTimeZone(timeZone)) return {
				tasks,
				applied: !1
			};
			let enabled = patch.enabled ?? current?.enabled ?? !1, restart = enabled && current?.enabled !== !0 || (current?.mode ?? "cron") !== mode, runCount = restart ? 0 : current?.runCount ?? 0, effectiveZone = timeZone ?? hostTimeZone, cleared = restart ? {
				endedAt: void 0,
				endedReason: void 0,
				skippedAt: void 0,
				skippedReason: void 0
			} : {
				endedAt: current?.endedAt,
				endedReason: current?.endedReason,
				skippedAt: current?.skippedAt,
				skippedReason: current?.skippedReason
			};
			if (mode === "once") {
				let at = patch.at ?? current?.at;
				return at === void 0 || !Number.isInteger(at) || enabled && at <= now ? {
					tasks,
					applied: !1
				} : {
					tasks: tasks.map((candidate) => candidate.id === id ? withSchedule(candidate, {
						enabled,
						mode: "once",
						at,
						cron: void 0,
						maxRuns: void 0,
						timeZone: timeZone ?? void 0,
						nextRunAt: enabled ? at : void 0,
						runCount,
						...cleared
					}, now) : candidate),
					applied: !0
				};
			}
			let cron = (patch.cron ?? current?.cron ?? "").trim();
			if (cron === "" || !isValidCron(cron)) return {
				tasks,
				applied: !1
			};
			let maxRuns = ("maxRuns" in patch ? patch.maxRuns : current?.maxRuns) ?? void 0;
			if (maxRuns !== void 0 && (!Number.isInteger(maxRuns) || maxRuns < 1)) return {
				tasks,
				applied: !1
			};
			let spent = maxRuns !== void 0 && runCount >= maxRuns, armed = enabled && !spent, nextRunAt = armed ? nextRunAtMs(cron, now, effectiveZone) : void 0;
			if (armed && nextRunAt === void 0) return {
				tasks,
				applied: !1
			};
			let exhausted = enabled && spent;
			return {
				tasks: tasks.map((candidate) => candidate.id === id ? withSchedule(candidate, {
					enabled: armed,
					mode: "cron",
					cron,
					at: void 0,
					maxRuns,
					timeZone: timeZone ?? void 0,
					nextRunAt,
					runCount,
					...exhausted ? {
						endedAt: now,
						endedReason: "limit"
					} : cleared
				}, now) : candidate),
				applied: !0
			};
		}
		/**
		* Roll a task's schedule rule forward (legacy pure-controller seam): persist
		* the next due instant and the trigger instant. No-op for tasks without a rule.
		* @param tasks - current ledger.
		* @param id - the task to roll forward.
		* @param nextRunAt - next due instant (may be undefined to clear).
		* @param lastTriggeredAt - the trigger instant of this run.
		* @param now - clock instant (ms epoch).
		*/
		function applyScheduleNextRun(tasks, id, nextRunAt, lastTriggeredAt, now) {
			return tasks.map((task) => task.id === id && task.archivedAt === void 0 && task.schedule !== void 0 ? withSchedule(task, {
				nextRunAt,
				lastTriggeredAt
			}, now) : task);
		}
		// src/core/use-cases/task-parent.ts
		/**
		* Parent-link use case: attach an existing on-board task under another as a
		* subtask, or detach it back to the root. The lineage gate is the same one
		* creation uses (unknown or archived parent, self, cycle, depth), so the two
		* ways into the tree cannot disagree. Pure ledger transition.
		*/
		/** Host error text per refusal reason (the wire carries the same strings). */
		let REJECTION_TEXT = {
			"unknown-task": "task not found",
			"unknown-parent": "parent task not found",
			"archived-parent": "parent task is archived",
			"self-parent": "a task cannot be its own parent",
			cycle: "a task cannot be attached under its own subtask",
			"depth-exceeded": "subtask depth limit exceeded"
		};
		/**
		* Attach or detach one task. A null (or blank) parent detaches, which is always
		* allowed for a known on-board task; attaching validates the whole chain so a
		* cyclic or too-deep ledger can never be stored.
		* @param tasks - current ledger.
		* @param id - the task being moved.
		* @param parentId - the new parent, or null to detach.
		* @param now - clock instant (ms epoch).
		* @param maxSubtaskDepth - deployment subtask depth limit.
		*/
		function applySetParent(tasks, id, parentId, now, maxSubtaskDepth = 1) {
			let task = tasks.find((candidate) => candidate.id === id);
			if (task === void 0) return {
				tasks,
				applied: !1,
				error: REJECTION_TEXT["unknown-task"]
			};
			if (task.archivedAt !== void 0) return {
				tasks,
				applied: !1,
				error: "archived task is read-only"
			};
			if (task.executions.some((execution) => execution.endedAt === void 0)) return {
				tasks,
				applied: !1,
				error: "running task cannot be re-parented"
			};
			let check = checkParentLink(tasks, id, parentId, normalizeSubtaskDepth(maxSubtaskDepth));
			if (!check.ok) return {
				tasks,
				applied: !1,
				error: REJECTION_TEXT[check.reason ?? "unknown-task"]
			};
			let nextParentId = parentId === null || parentId === "" ? void 0 : parentId;
			return nextParentId === task.parentId ? {
				tasks: [...tasks],
				applied: !0
			} : {
				tasks: tasks.map((candidate) => candidate.id === id ? {
					...candidate,
					parentId: nextParentId,
					updatedAt: now
				} : candidate),
				applied: !0
			};
		}
		// src/core/use-cases/task-tag.ts
		/**
		* Label-management use cases (issue: labels could not be cleaned up).
		*
		* A label lives on every task that carries it, so renaming or removing one is a
		* ledger-wide edit, not a task edit: the board's label row is the union of the
		* labels in use, and without these two transitions a label created by an
		* afternoon experiment stayed on the board forever.
		*
		* Both transitions are pure ledger rewrites (no persistence, no notify — the
		* controller and the Host ledger orchestrate those), and both are idempotent:
		* a label that no task carries changes nothing and reports no error for the
		* delete path (the desired end state already holds), while a rename from an
		* unknown label is refused so a stale tab cannot silently do nothing.
		*
		* Renaming onto a name that is already in use MERGES the two: a task carrying
		* both keeps the row it already had (with its execution hint) and loses the
		* duplicate, which is the only reading that cannot lose a hint the user typed.
		*
		* Clearing up is the third ledger-wide transition, and it is a SELECTION rather
		* than a fourth rewrite: {@link cleanupCandidates} names the labels that are
		* both rarely used and attached only to finished tasks, and each of them then
		* leaves through {@link applyDeleteTag} like any other delete. One delete path,
		* one meaning — a label never disappears by a second rule written beside the
		* first.
		*/
		/** Trim a label name the way creation does. */
		function normalizeName(value) {
			return value.trim();
		}
		/** Whether any task in the ledger carries this label. */
		function carries(tasks, name) {
			return collectKnownTags(tasks).some((tag) => tag.name === name);
		}
		/**
		* Rename one label everywhere, merging into an existing label of the target
		* name. Every touched task gets a fresh updatedAt; untouched tasks keep theirs.
		* @param tasks - current ledger.
		* @param from - the label to rename.
		* @param to - the new name (an existing name merges the two labels).
		* @param now - clock instant (ms epoch).
		* @returns the rewritten ledger, or a refusal.
		*/
		function applyRenameTag(tasks, from, to, now) {
			let source = normalizeName(from), target = normalizeName(to);
			if (source === "" || target === "") return {
				tasks,
				changed: !1,
				error: "a label name is required"
			};
			if (target.length > 32) return {
				tasks,
				changed: !1,
				error: "label name is too long"
			};
			if (source === target) return {
				tasks,
				changed: !1
			};
			if (!carries(tasks, source)) return {
				tasks,
				changed: !1,
				error: "label not found"
			};
			let changed = !1, next = tasks.map((task) => {
				let tags = task.tags;
				if (tags === void 0 || !tags.some((tag) => tag.name === source)) return task;
				changed = !0;
				let hasTarget = tags.some((tag) => tag.name === target), merged = [];
				for (let tag of tags) {
					if (hasTarget && tag.name === source) continue;
					let name = tag.name === source ? target : tag.name;
					merged.some((entry) => entry.name === name) || merged.push(name === tag.name ? tag : {
						...tag,
						name
					});
				}
				return {
					...task,
					tags: normalizeTags(merged),
					updatedAt: now
				};
			});
			return {
				tasks: changed ? next : tasks,
				changed
			};
		}
		/**
		* Remove one label from every task that carries it. Archived cards are included:
		* the board's label row draws from the whole ledger, so a label left on an
		* archived card would come straight back into the filter.
		* @param tasks - current ledger.
		* @param name - the label to remove.
		* @param now - clock instant (ms epoch).
		* @returns the rewritten ledger.
		*/
		function applyDeleteTag(tasks, name, now) {
			let target = normalizeName(name);
			if (target === "") return {
				tasks,
				changed: !1,
				error: "a label name is required"
			};
			let changed = !1, next = tasks.map((task) => {
				let tags = task.tags;
				return tags === void 0 || !tags.some((tag) => tag.name === target) ? task : (changed = !0, {
					...task,
					tags: normalizeTags(tags.filter((tag) => tag.name !== target)),
					updatedAt: now
				});
			});
			return {
				tasks: changed ? next : tasks,
				changed
			};
		}
		/**
		* Labels that are both rarely used and finished with: fewer tasks carry them
		* than `threshold`, and every one of those tasks is done or failed.
		*
		* The judgement reads the whole ledger it is given — the board's label row and
		* the archive draw from the same set, so an archived card counts towards a
		* label's usage and can keep it alive on its own. Archiving alone decides
		* nothing: an archived card in a finished column lets its label through, while
		* an archived card still in backlog, todo or running holds it back, because a
		* label that live work still points at is not junk.
		*
		* A non-finite threshold selects nothing (a missing number has no reading that
		* is safe to act on); a threshold at or below one selects nothing either, since
		* a label by definition sits on at least one task and none can carry fewer.
		*
		* Order follows {@link collectKnownTags}, which is the order the manager lists
		* labels in, and the count is the same number the manager shows per label.
		* @param tasks - the whole ledger (board and archive).
		* @param threshold - exclusive upper bound on the usage count.
		* @returns the labels a cleanup may remove, in listing order.
		*/
		function cleanupCandidates(tasks, threshold) {
			if (!Number.isFinite(threshold)) return [];
			let counts = /* @__PURE__ */ new Map(), unfinished = /* @__PURE__ */ new Set();
			for (let task of tasks) {
				let settled = task.status === "done" || task.status === "failed";
				for (let tag of task.tags ?? []) counts.set(tag.name, (counts.get(tag.name) ?? 0) + 1), settled || unfinished.add(tag.name);
			}
			let candidates = [];
			for (let tag of collectKnownTags(tasks)) {
				let count = counts.get(tag.name) ?? 0;
				count >= threshold || unfinished.has(tag.name) || candidates.push({
					name: tag.name,
					count
				});
			}
			return candidates;
		}
		// src/core/use-cases/task-update.ts
		/**
		* Update-task use case: apply an editable-field patch (title/description/
		* prompt plus the execution targets workspaceId/mode/permission) with a
		* fresh updatedAt. Pure ledger transition (no persistence or notify — the
		* controller orchestrates those).
		*
		* An explicit `undefined` in the patch clears the field (the task falls
		* back to the runtime default); an unknown permission string is ignored so
		* stale UI can never persist a value the execution service rejects.
		*/
		/** The fields that edit the task's content (what the user reads and what the
		* next execution sends). Unlike the execution targets they stay editable only
		* while the task has never started executing — after the first run the
		* recorded prompt is the record of what actually ran, so it becomes read-only.
		*/
		let TASK_CONTENT_FIELDS = [
			"title",
			"description",
			"prompt"
		];
		[...TASK_CONTENT_FIELDS];
		/**
		* Whether a task's content may still be edited: the task must be on-board
		* (not archived) and must never have started executing. Fail-closed: a task
		* with any execution record — running, settled, or cancelled before launch —
		* keeps its content fixed. The run, not the column, is the trigger: a card
		* parked in 'running' by hand has nothing recorded yet and stays editable.
		*/
		function canEditTaskContent(task) {
			return task.archivedAt === void 0 && task.executions.length === 0;
		}
		/** Keep an unknown permission string from entering the ledger. */
		function normalizePermission(current, value) {
			if (value !== void 0) return isTaskPermission(value) ? value : current;
		}
		/**
		* Apply an update across the ledger. Tasks that do not match the id are left
		* untouched; the matched task receives the patch plus a fresh updatedAt.
		* @param tasks - current ledger.
		* @param id - the task to update.
		* @param patch - editable-field changes.
		* @param now - clock instant (ms epoch).
		*/
		function applyUpdateTask(tasks, id, patch, now) {
			return tasks.map((task) => {
				if (task.id !== id) return task;
				let { freeze: freezePatch, handover: handoverPatch, tags: tagsPatch, attachments: attachmentsPatch, ...rest } = patch, workspaceId = "workspaceId" in patch ? normalizeTargetId(patch.workspaceId) : void 0, mode = "mode" in patch ? normalizeTargetId(patch.mode) : void 0, permission = "permission" in patch ? normalizePermission(task.permission, patch.permission) : void 0, model = "model" in patch ? normalizeTargetId(patch.model) : void 0, reasoningEffort = "reasoningEffort" in patch ? normalizeTargetId(patch.reasoningEffort) : void 0, next = {
					...task,
					...rest,
					updatedAt: now
				};
				for (let field of TASK_CONTENT_FIELDS) {
					if (!(field in patch)) continue;
					let value = patch[field];
					next[field] = value === void 0 ? task[field] : value.trim();
				}
				return next.freeze = freezePatch == null ? void 0 : freezeOf(freezePatch, now), next.handover = handoverPatch == null ? void 0 : {
					...handoverPatch,
					bundledAt: now
				}, "tags" in patch && (next.tags = tagsPatch == null ? void 0 : normalizeTags(tagsPatch)), "attachments" in patch && (next.attachments = attachmentsPatch == null ? void 0 : normalizeAttachments(attachmentsPatch)), ("permission" in patch && patch.permission !== void 0 && patch.permission !== task.permission || "handover" in patch) && (next.permissionConfirmedAt = void 0), "reuseSession" in patch && (next.reuseSession = patch.reuseSession === !0 || void 0), "goalRun" in patch && (next.goalRun = patch.goalRun === !0 || void 0), "skipVerification" in patch && (next.skipVerification = patch.skipVerification === !0 || void 0), (workspaceId !== void 0 || "workspaceId" in patch) && (next.workspaceId = workspaceId), (mode !== void 0 || "mode" in patch) && (next.mode = mode), (permission !== void 0 || "permission" in patch) && (next.permission = permission), (model !== void 0 || "model" in patch) && (next.model = model), (reasoningEffort !== void 0 || "reasoningEffort" in patch) && (next.reasoningEffort = reasoningEffort), next;
			});
		}
		// src/core/controller.ts
		function currentOf(sessions) {
			return sessions?.current();
		}
		/** Stable id shared by the board's sidebar panel row and its main-slot page. */
		let TASK_BOARD_PANEL_ID = "task-board";
		/** The selected task (resolved from the ledger), or undefined. */
		function selectedTaskOf(snapshot) {
			if (snapshot.selectedTaskId !== void 0) return snapshot.tasks.find((task) => task.id === snapshot.selectedTaskId);
		}
		function randomUuid() {
			let randomUUID = globalThis.crypto?.randomUUID;
			if (randomUUID !== void 0) return randomUUID.call(globalThis.crypto);
			let bytes = globalThis.crypto?.getRandomValues(/* @__PURE__ */ new Uint8Array(16));
			if (bytes === void 0) return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
			bytes[6] = bytes[6] & 15 | 64, bytes[8] = bytes[8] & 63 | 128;
			let hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
			return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
		}
		function messageOf(error) {
			return error instanceof Error ? error.message : String(error);
		}
		/**
		* Board controller (see module doc). All mutations bump the snapshot and
		* persist through the store; UI and DOM mounts subscribe and re-render.
		*/
		var BoardController = class {
			tasks = [];
			boardOpen = !1;
			archiveView = !1;
			selectedTaskId;
			executionOptions = {
				workspaces: [],
				presets: [],
				models: []
			};
			workspaceCreator;
			listeners = /* @__PURE__ */ new Set();
			disposers = [];
			now;
			uuid;
			pendingTaskIds = /* @__PURE__ */ new Set();
			taskQueues = /* @__PURE__ */ new Map();
			transportError;
			hostState;
			remoteSync;
			remoteTarget;
			remoteFull = !1;
			remoteUnknown = !1;
			remotePreserveError;
			/** Provider visibility predicates (immutable array; replaced on change). */
			visibility = [];
			/** Provider source-group selectors (immutable array; replaced on change). */
			grouping = [];
			remoteSubscribed = !1;
			remoteInitialization;
			deps;
			/** @param deps - store and the sessions navigation face. */
			constructor(deps) {
				this.deps = deps, this.now = deps.now ?? (() => Date.now()), this.uuid = deps.uuid ?? randomUuid;
			}
			/** Load the persisted ledger and start the navigation/status subscriptions. */
			start() {
				this.tasks = this.deps.store.load(), this.deps.transport !== void 0 && this.initializeRemote();
				let unsubscribeExternal = this.deps.transport === void 0 ? this.deps.store.subscribeExternal?.(() => {
					this.tasks = this.deps.store.load(), this.notify();
				}) : void 0;
				unsubscribeExternal !== void 0 && this.disposers.push(unsubscribeExternal), this.disposers.push(this.deps.sessions.subscribe(() => {
					this.onSessionsChanged();
				})), this.notify();
			}
			/** Stop all subscriptions and drop retained state (idempotent). */
			dispose() {
				for (let dispose of this.disposers.splice(0)) dispose();
				this.listeners.clear();
			}
			getSnapshot() {
				return {
					tasks: this.tasks,
					boardOpen: this.boardOpen,
					archiveView: this.archiveView,
					selectedTaskId: this.selectedTaskId,
					executionOptions: this.executionOptions,
					pendingTaskIds: [...this.pendingTaskIds],
					...this.workspaceCreator === void 0 ? {} : { canCreateWorkspace: !0 },
					...typeof this.deps.transport?.parseDraft == "function" ? { canParseTask: !0 } : {},
					...this.transportError === void 0 ? {} : { transportError: this.transportError },
					...this.hostState === void 0 ? {} : { host: this.hostState },
					visibility: this.visibility,
					grouping: this.grouping,
					...this.hostState?.extensions === void 0 ? {} : { extensions: this.hostState.extensions }
				};
			}
			/**
			* Register one card-visibility predicate. The returned disposer removes it;
			* both changes notify subscribers so the board re-renders.
			*/
			registerVisibility(predicate) {
				return this.visibility = [...this.visibility, predicate], this.notify(), () => {
					let next = this.visibility.filter((candidate) => candidate !== predicate);
					next.length !== this.visibility.length && (this.visibility = next, this.notify());
				};
			}
			/** Register one source-group selector; registration order breaks ownership ties. */
			registerGrouping(selector) {
				return this.grouping = [...this.grouping, selector], this.notify(), () => {
					let next = this.grouping.filter((candidate) => candidate !== selector);
					next.length !== this.grouping.length && (this.grouping = next, this.notify());
				};
			}
			/**
			* Deliver one provider action through the board's same-origin channel. A
			* board without a Host transport (the legacy in-memory path) refuses it.
			*/
			async dispatchExtension(request) {
				if (this.deps.transport === void 0) return !1;
				let action = {
					kind: "extension-action",
					extensionId: request.extensionId,
					action: request.action,
					...request.taskId === void 0 ? {} : { taskId: request.taskId },
					...request.payload === void 0 ? {} : { payload: request.payload }
				};
				return await this.commitRemote(action, request.taskId);
			}
			subscribe(fn) {
				return this.listeners.add(fn), () => {
					this.listeners.delete(fn);
				};
			}
			/** Whether production mutations are confirmed by the Host transport. */
			isHostBacked() {
				return this.deps.transport !== void 0;
			}
			/** Retry initial migration/state synchronization after an explicit Host error. */
			async retryHostSync() {
				return await this.initializeRemote();
			}
			/**
			* Re-read the authoritative Host snapshot.
			*
			* The board's volatile deployment configuration — the new-card defaults among
			* it — is republished the moment the settings document is written, but the SSE
			* frame that republish emits carries the value as of BEFORE the write (the
			* loader hands the update to the fiber while the new document is not yet
			* visible to it), so a mirror that followed frames alone would stay one edit
			* behind and the create dialog would prefill from the previous defaults for
			* the rest of the session. The surface that owns the write asks for the
			* snapshot again instead of trusting the frame.
			*/
			refreshHostState() {
				this.refreshRemote();
			}
			/**
			* Show the board. The layout owns which panel the center column renders, so
			* the state flip and the panel selection travel together here; a composition
			* with no layout face (tests, a shell-less host) still flips the state.
			*
			* The selection is requested AFTER the snapshot flips so a subscriber
			* rendering against `boardOpen` never observes "open" while the shell still
			* shows the conversation.
			*/
			openBoard() {
				this.boardOpen || (this.boardOpen = !0, this.notify(), this.selectPanel(TASK_BOARD_PANEL_ID));
			}
			/**
			* Return the center column to the conversation. The layout's own selection is
			* the source of truth for what the column renders, so this asks for the
			* conversation explicitly rather than only clearing local state.
			*/
			closeBoard() {
				this.boardOpen = !1, this.notify(), this.selectPanel(null);
			}
			toggleBoard() {
				this.boardOpen ? this.closeBoard() : this.openBoard();
			}
			/**
			* Reflect a panel selection that came from OUTSIDE this controller (the user
			* clicked another sidebar row, or the layout dropped the panel id). Keeps
			* `boardOpen` aligned with what the column actually shows without asking the
			* layout to select anything back.
			* @param panelId - the layout's current panel id, or null for the conversation.
			*/
			syncPanelSelection(panelId) {
				let open = panelId === TASK_BOARD_PANEL_ID;
				open !== this.boardOpen && (this.boardOpen = open, this.notify());
			}
			/** Ask the layout to select a panel; a shell that serves no layout face is a no-op. */
			selectPanel(panelId) {
				try {
					this.deps.panel?.select(panelId);
				} catch {}
			}
			/**
			* Switch between the kanban columns and the archive view. Leaving the
			* archive view with an archived task still selected closes the selection —
			* the detail overlay must not linger over a task that is off-board.
			*/
			toggleArchiveView() {
				this.archiveView = !this.archiveView, !this.archiveView && this.selectedTaskId !== void 0 && this.tasks.find((task) => task.id === this.selectedTaskId)?.archivedAt !== void 0 && (this.selectedTaskId = void 0), this.notify();
			}
			openTask(id) {
				this.tasks.some((task) => task.id === id) && (this.selectedTaskId = id, this.notify());
			}
			closeTask() {
				this.selectedTaskId !== void 0 && (this.selectedTaskId = void 0, this.notify());
			}
			createTask(input) {
				let id = this.uuid(), { task, tasks } = applyCreateTask(this.tasks, input, this.now(), id, this.mirrorDepth(), void 0, this.hostState?.cardDefaults);
				if (task !== void 0) return this.tasks = [...tasks], this.persistAndNotify(), task;
			}
			/** Create through the Host and expose the task only after confirmation. */
			async createTaskConfirmed(input) {
				if (this.deps.transport === void 0) return this.createTask(input);
				let id = this.uuid();
				if (applyCreateTask(this.tasks, input, this.now(), id, this.mirrorDepth(), void 0, this.hostState?.cardDefaults).task !== void 0) return await this.commitRemote({
					kind: "create",
					id,
					input
				}, id) ? this.tasks.find((task) => task.id === id) : void 0;
			}
			/**
			* Apply an editable-field patch (task content + execution targets).
			* Host-backed: the Host ledger owns the fail-closed checks (the content of
			* an executed task is read-only) and confirms the mutation, so the resolved
			* value reflects whether the Host accepted it; the legacy in-memory path
			* applies and persists synchronously.
			* @returns true when the patch was accepted by the authority.
			*/
			async updateTask(id, patch) {
				return this.deps.transport === void 0 ? (this.tasks = [...applyUpdateTask(this.tasks, id, patch, this.now())], this.persistAndNotify(), !0) : await this.commitRemote({
					kind: "update",
					taskId: id,
					patch
				}, id);
			}
			/**
			* Replace (a part of) the picker option sets the UI feeds (workspace list
			* and agent-preset roster come from the runtime, not the ledger).
			*/
			setExecutionOptions(patch) {
				this.executionOptions = {
					...this.executionOptions,
					...patch
				}, this.notify();
			}
			/** Wire (or clear) the runtime's project registration face (issue #1536). */
			setWorkspaceCreator(creator) {
				this.workspaceCreator = creator, this.notify();
			}
			/**
			* Register an existing host directory as a DSH project, exactly as the GUI's
			* own "add project" does; the runtime's failure message surfaces unchanged.
			*/
			async createWorkspace(path) {
				if (this.workspaceCreator === void 0) throw Error("workspace creation is unavailable");
				return await this.workspaceCreator(path);
			}
			/** Whether this deployment can parse pasted text into task fields (issue #1540). */
			canParseTask() {
				return typeof this.deps.transport?.parseDraft == "function";
			}
			/**
			* Parse pasted text into task fields through the Host. The transport already
			* phrases every failure for the user, so its message surfaces unchanged.
			*/
			async parseTaskDraft(request, signal) {
				let transport = this.deps.transport, parse = transport?.parseDraft;
				if (transport === void 0 || parse === void 0) throw Error("task parsing is unavailable");
				return await parse.call(transport, request, signal);
			}
			/**
			* Upload one attachment into the Host's attachment storage.
			*
			* The form calls this when the card is SAVED, never when a file is picked:
			* a staged file is a local preview until the card is really saved.
			* @param file - the picked file.
			* @param kind - whether the file is stored as an image or verbatim.
			* @returns the metadata the Host computed, or undefined when this
			*   deployment serves no attachment storage.
			*/
			async uploadAttachment(file, kind) {
				let transport = this.deps.transport, upload = transport?.uploadAttachment;
				if (transport !== void 0 && upload !== void 0) return await upload.call(transport, file, kind);
			}
			moveTask(id, status) {
				this.deps.transport === void 0 ? (this.tasks = this.tasks.map((task) => task.id === id ? withStatus(task, status, this.now()) : task), this.persistAndNotify()) : this.commitRemote({
					kind: "move",
					taskId: id,
					status
				}, id);
			}
			deleteTask(id) {
				if (this.deps.transport !== void 0) {
					this.commitRemote({
						kind: "delete",
						taskId: id
					}, id);
					return;
				}
				let { tasks, selectionCleared } = applyDeleteTask(this.tasks, this.selectedTaskId, id);
				this.tasks = [...tasks], selectionCleared && (this.selectedTaskId = void 0), this.persistAndNotify();
			}
			/**
			* Archive a task from any status but `running`, whose lifecycle the runner
			* keeps exclusive ownership of until it settles.
			* @returns true when applied.
			*/
			archiveTask(id) {
				let { tasks, archived } = applyArchiveTask(this.tasks, id, this.now(), this.mirrorDepth());
				return archived ? this.deps.transport === void 0 ? (this.tasks = [...tasks], this.persistAndNotify(), !0) : (this.commitRemote({
					kind: "archive",
					taskId: id
				}, id), !0) : !1;
			}
			/**
			* Attach an existing task under a parent (or detach it with a null parent)
			* through the Host. The lineage gate — parent exists and is on-board, no
			* cycle, depth within the deployment limit — belongs to the Host; a refusal
			* surfaces through the transport error like every other rejected action.
			* @returns true when the link was accepted by the authority.
			*/
			async setParent(id, parentId) {
				if (this.deps.transport === void 0) {
					let result = applySetParent(this.tasks, id, parentId, this.now(), this.mirrorDepth());
					return result.applied ? (this.tasks = [...result.tasks], this.persistAndNotify(), !0) : !1;
				}
				return await this.commitRemote({
					kind: "set-parent",
					taskId: id,
					parentId
				}, id);
			}
			/** Restore an archived task back onto the board (same status column). */
			restoreTask(id) {
				let { tasks, archived } = applyRestoreTask(this.tasks, id, this.now(), this.mirrorDepth());
				return archived ? this.deps.transport === void 0 ? (this.tasks = [...tasks], this.selectedTaskId === id && (this.selectedTaskId = void 0), this.persistAndNotify(), !0) : (this.commitRemote({
					kind: "restore",
					taskId: id
				}, id).then((restored) => {
					restored && this.selectedTaskId === id && this.closeTask();
				}), !0) : !1;
			}
			/**
			* Rename one label across the whole ledger; a name already in use merges the
			* two labels. Host-backed: the ledger owns the transition and confirms it, so
			* the board's label row reflects whether the Host accepted the edit.
			* @returns true when the edit was accepted by the authority.
			*/
			async renameTag(from, to) {
				if (this.deps.transport !== void 0) return await this.commitRemote({
					kind: "rename-tag",
					from,
					to
				});
				let result = applyRenameTag(this.tasks, from, to, this.now());
				return result.error === void 0 && (result.changed && (this.tasks = [...result.tasks], this.persistAndNotify()), !0);
			}
			/**
			* Remove one label from every task that carries it, board and archive alike —
			* the board's label row is drawn from the whole ledger, so a label left on an
			* archived card would come straight back.
			* @returns true when the edit was accepted by the authority.
			*/
			async deleteTag(name) {
				if (this.deps.transport !== void 0) return await this.commitRemote({
					kind: "delete-tag",
					name
				});
				let result = applyDeleteTag(this.tasks, name, this.now());
				return result.error === void 0 && (result.changed && (this.tasks = [...result.tasks], this.persistAndNotify()), !0);
			}
			/**
			* Update a task's schedule rule. An unusable plan (blank or invalid cron, a
			* one-shot with no future instant, a non-positive run cap) is rejected
			* (returns false, state untouched). When the rule ends up enabled the next
			* run instant is computed immediately — a one-shot's next instant IS its
			* planned instant — and a disabled rule carries none. Delegates the domain
			* transition to the schedule use case.
			* @param id - the task to schedule.
			* @param patch - fields to change (absent fields keep their current value).
			* @returns true when applied, false when rejected (unknown task / unusable plan).
			*/
			setSchedule(id, patch) {
				let hostTimeZone = this.hostState?.scheduler.timeZone ?? resolveHostTimeZone(), { tasks, applied } = applySetSchedule(this.tasks, id, patch, this.now(), hostTimeZone);
				return applied ? this.deps.transport === void 0 ? (this.tasks = [...tasks], this.persistAndNotify(), !0) : (this.commitRemote({
					kind: "set-schedule",
					taskId: id,
					patch
				}, id), !0) : !1;
			}
			/**
			* Legacy pure-controller seam retained for migration-focused tests. The
			* production browser never rolls schedules; the Host ledger owns them.
			*/
			applyScheduleNextRun(id, nextRunAt, lastTriggeredAt) {
				let next = applyScheduleNextRun(this.tasks, id, nextRunAt, lastTriggeredAt, this.now());
				this.tasks = [...next], this.persistAndNotify();
			}
			/**
			* Reload the legacy v1 store without notifying subscribers. Production v2
			* reads Host snapshots instead; this remains only for isolated legacy tests.
			*/
			reloadFromStore() {
				this.tasks = this.deps.store.load();
			}
			/**
			* Jump to an execution's session transcript. Selecting the session changes
			* `current`, which closes the board (the conversation view takes over).
			* @param sessionId - the execution session to open.
			*/
			openSession(sessionId) {
				this.closeBoard(), this.deps.sessions.open(sessionId);
			}
			/**
			* Request a Host execution for a task: the Host ledger owns the running
			* transition, the execution record, and the settlement. A second call
			* while the task is already running is ignored; without a Host transport
			* the run is refused (returns false).
			*/
			async runTask(id) {
				let task = this.tasks.find((candidate) => candidate.id === id);
				return task === void 0 || task.archivedAt !== void 0 || hasOpenExecution(task) || this.deps.transport === void 0 ? !1 : await this.commitRemote({
					kind: "run",
					taskId: id
				}, id, currentOf(this.deps.sessions));
			}
			/**
			* Confirm a card's above-default permission binding through the Host
			* (resolves the pending-confirmation transaction; no-op otherwise).
			*/
			async confirmPermission(id) {
				return this.tasks.find((candidate) => candidate.id === id) === void 0 ? !1 : this.deps.transport === void 0 ? (this.tasks = this.tasks.map((candidate) => candidate.id === id ? {
					...candidate,
					permissionConfirmedAt: this.now(),
					updatedAt: this.now()
				} : candidate), this.persistAndNotify(), !0) : await this.commitRemote({
					kind: "confirm-permission",
					taskId: id
				}, id);
			}
			/** Re-run a settled task through the Host (the Host replans and executes). */
			async rerunTask(id) {
				let task = this.tasks.find((candidate) => candidate.id === id);
				task !== void 0 && task.archivedAt === void 0 && this.deps.transport !== void 0 && await this.commitRemote({
					kind: "rerun",
					taskId: id
				}, id, currentOf(this.deps.sessions));
			}
			/**
			* Session-list notifications fire for all kinds of incidental churn
			* (background navigation, the Host runner creating and selecting a fresh
			* execution session, settlement, other plugins), so closing on `current`
			* changes would evict the board without the user asking. The board closes
			* only on explicit user navigation: selecting another panel (the layout owns
			* selection, and `syncPanelSelection` follows it) or the board's own actions
			* (openSession / close). Keeping the hook preserves the subscription
			* contract for future listeners.
			*/
			onSessionsChanged() {}
			persistAndNotify() {
				this.deps.transport === void 0 && this.deps.store.save(this.tasks), this.notify();
			}
			async commitRemote(action, taskId, initiator) {
				if (this.deps.transport === void 0) return !0;
				if (taskId === void 0) return await this.performRemote(action, initiator);
				let operation = (this.taskQueues.get(taskId) ?? Promise.resolve()).catch(() => {}).then(async () => await this.performRemote(action, initiator)), tail = operation.then(() => {}, () => {});
				this.taskQueues.set(taskId, tail), this.pendingTaskIds.add(taskId), this.notify();
				try {
					return await operation;
				} finally {
					this.taskQueues.get(taskId) === tail && (this.taskQueues.delete(taskId), this.pendingTaskIds.delete(taskId), this.notify());
				}
			}
			async performRemote(action, initiator) {
				let transport = this.deps.transport;
				if (transport === void 0) return !0;
				this.transportError = void 0, this.notify();
				try {
					return this.acceptRemote(await transport.action(action, initiator)) || await this.refreshRemote();
				} catch (error) {
					return await this.refreshRemote(messageOf(error)), !1;
				}
			}
			async initializeRemote() {
				if (this.remoteInitialization !== void 0) return await this.remoteInitialization;
				let initialization = this.doInitializeRemote();
				this.remoteInitialization = initialization;
				try {
					return await initialization;
				} finally {
					this.remoteInitialization === initialization && (this.remoteInitialization = void 0);
				}
			}
			async doInitializeRemote() {
				let transport = this.deps.transport;
				if (transport === void 0) return !0;
				try {
					return this.acceptRemote(await transport.bootstrap(this.tasks)), this.remoteSubscribed || (this.remoteSubscribed = !0, this.disposers.push(transport.subscribe((event) => {
						this.onRemoteEvent(event);
					}))), !0;
				} catch (error) {
					return this.transportError = messageOf(error), this.notify(), !1;
				}
			}
			/** Announcements describe documents, including mirror-only changes at one revision. */
			onRemoteEvent(event) {
				this.syncRemote(event === void 0 ? {} : { event });
			}
			/**
			* Deployment subtask depth limit the browser mirrors from the last Host
			* snapshot; the fallback is the deployment default for the legacy path (no
			* transport) and for the window before the first snapshot arrives.
			*/
			mirrorDepth() {
				return this.hostState?.maxSubtaskDepth ?? 1;
			}
			/**
			* Project a Host snapshot onto the browser's mirror. Every snapshot the
			* transport serves is a full document (bootstrap/state/action all answer
			* `TaskBoardHostService.snapshot()`), so the deployment constants the UI reads
			* — the session-default permission the confirmation banner compares against,
			* the subtask depth limit, the platform switches and the extensions a provider
			* published — are taken as published, carried over only where the snapshot
			* itself omits the key.
			*/
			mirrorOf(snapshot) {
				let sessionDefaultPermission = snapshot.sessionDefaultPermission ?? this.hostState?.sessionDefaultPermission, maxSubtaskDepth = snapshot.maxSubtaskDepth ?? this.hostState?.maxSubtaskDepth, goalRunEnabled = snapshot.goalRunEnabled ?? this.hostState?.goalRunEnabled, cardDefaults = snapshot.cardDefaults, extensions = snapshot.extensions ?? this.hostState?.extensions, attachmentLimits = snapshot.attachmentLimits ?? this.hostState?.attachmentLimits;
				return {
					revision: snapshot.revision,
					scheduler: snapshot.scheduler,
					power: snapshot.power,
					...sessionDefaultPermission === void 0 ? {} : { sessionDefaultPermission },
					...maxSubtaskDepth === void 0 ? {} : { maxSubtaskDepth },
					...goalRunEnabled === void 0 ? {} : { goalRunEnabled },
					...cardDefaults === void 0 ? {} : { cardDefaults },
					...extensions === void 0 ? {} : { extensions },
					...attachmentLimits === void 0 ? {} : { attachmentLimits }
				};
			}
			async refreshRemote(preserveError) {
				return await this.syncRemote({
					full: !0,
					...preserveError === void 0 ? {} : { preserveError }
				});
			}
			async syncRemote(request = {}) {
				if (this.deps.transport === void 0 || (request.event !== void 0 && (this.remoteTarget = request.event), request.full === !0 && (this.remoteFull = !0), request.preserveError !== void 0 && (this.remotePreserveError = request.preserveError), request.event === void 0 && request.full !== !0 && this.remoteSync === void 0 && (this.remoteUnknown = !0), request.full !== !0 && globalThis.document?.visibilityState === "hidden")) return !0;
				if (this.remoteSync !== void 0) return await this.remoteSync;
				let running = Promise.resolve().then(async () => {
					try {
						for (;;) {
							if (globalThis.document?.visibilityState === "hidden" && !this.remoteFull) return !0;
							let target = this.remoteTarget, full = this.remoteFull, unknown = this.remoteUnknown, preserveError = this.remotePreserveError;
							this.remoteTarget = void 0, this.remoteFull = !1, this.remoteUnknown = !1, this.remotePreserveError = void 0;
							let ok = !0;
							if (full || unknown && target === void 0) ok = await this.readRemote(preserveError);
							else if (target !== void 0) {
								let etag = this.deps.transport?.currentEtag?.();
								(this.hostState === void 0 || target.revision !== this.hostState.revision || target.etag !== void 0 && target.etag !== etag) && (ok = await this.applyRemoteDelta());
							}
							if (!ok) return !1;
							if (this.remoteTarget === void 0 && !this.remoteFull && !this.remoteUnknown) return !0;
						}
					} finally {
						this.remoteSync = void 0;
					}
				});
				return this.remoteSync = running, await running;
			}
			async readRemote(preserveError) {
				let transport = this.deps.transport;
				if (transport === void 0) return !0;
				try {
					let snapshot = await transport.state();
					return snapshot === HOST_NOT_MODIFIED ? this.transportError !== void 0 && preserveError === void 0 && (this.transportError = void 0, this.notify()) : this.acceptRemote(snapshot), preserveError !== void 0 && (this.transportError = preserveError, this.notify()), !0;
				} catch (error) {
					return this.transportError = preserveError ?? messageOf(error), this.notify(), !1;
				}
			}
			async applyRemoteDelta() {
				let transport = this.deps.transport, base = this.hostState;
				if (typeof transport?.delta != "function" || base === void 0) return await this.readRemote();
				let answer;
				try {
					answer = await transport.delta(base.revision);
				} catch (error) {
					return this.transportError = messageOf(error), this.notify(), !1;
				}
				if (typeof answer != "object" || !answer || Array.isArray(answer)) return await this.readRemote();
				let delta = answer, mirror = delta.mirror, merged = mergeTaskDelta(this.tasks, answer);
				if (this.hostState !== base || delta.fallback === !0 || merged === void 0 || !Number.isSafeInteger(delta.revision) || delta.revision < base.revision || typeof delta.etag != "string" || delta.etag === "" || typeof mirror != "object" || !mirror || Array.isArray(mirror) || mirror.schemaVersion !== 7 || mirror.scheduler === void 0 || mirror.scheduler === null || typeof mirror.scheduler != "object" || mirror.scheduler.ledgerId !== base.scheduler.ledgerId || mirror.power === void 0 || mirror.power === null || typeof mirror.power != "object") return await this.readRemote();
				let snapshot = {
					...mirror,
					revision: delta.revision,
					tasks: merged
				};
				return this.acceptRemote(snapshot) ? (transport.acceptDelta?.(delta.etag), !0) : await this.readRemote();
			}
			acceptRemote(snapshot) {
				return this.hostState?.scheduler.ledgerId === snapshot.scheduler.ledgerId && this.hostState !== void 0 && snapshot.revision < this.hostState.revision ? !1 : (this.tasks = [...snapshot.tasks], this.hostState = this.mirrorOf(snapshot), this.transportError = void 0, this.selectedTaskId !== void 0 && !this.tasks.some((task) => task.id === this.selectedTaskId) && (this.selectedTaskId = void 0), !this.archiveView && this.selectedTaskId !== void 0 && this.tasks.find((task) => task.id === this.selectedTaskId)?.archivedAt !== void 0 && (this.selectedTaskId = void 0), this.notify(), !0);
			}
			notify() {
				for (let fn of [...this.listeners]) fn();
			}
		};
		// src/client/board/model-options.ts
		/** A plain JSON object, or undefined for anything else (including arrays). */
		function record(value) {
			return typeof value == "object" && value && !Array.isArray(value) ? value : void 0;
		}
		/** A non-empty string, or undefined. */
		function text(value) {
			return typeof value == "string" && value !== "" ? value : void 0;
		}
		/** The effort ids an adapter published for one model, in catalog order. */
		function effortIdsOf(reasoning) {
			let efforts = [];
			for (let entry of Array.isArray(reasoning.efforts) ? reasoning.efforts : []) {
				let id = text(record(entry)?.id);
				id !== void 0 && !efforts.includes(id) && efforts.push(id);
			}
			return efforts;
		}
		/**
		* What the catalog declares about one model's reasoning: a published
		* `reasoning` block is what "this route reasons" means, and a model published
		* without one is declared to have none. A model the reply never described at
		* all is a different state, expressed by the row carrying no capability.
		*/
		function reasoningOf(model) {
			let reasoning = record(model.reasoning);
			if (reasoning === void 0) return { supported: !1 };
			let efforts = effortIdsOf(reasoning);
			return {
				supported: !0,
				...efforts.length === 0 ? {} : { efforts }
			};
		}
		/**
		* One picker row, or undefined when the entry carries no usable id.
		* @param withCapability - whether this reply declares reasoning metadata at
		* all; the flat discovery list does not, so its rows stay silent about it.
		*/
		function rowOf(model, provider, withCapability) {
			let id = text(model.id);
			if (id === void 0) return;
			let reasoning = withCapability ? reasoningOf(model) : void 0;
			return {
				id: provider === void 0 ? id : `${provider}/${id}`,
				name: text(model.name) ?? id,
				...provider === void 0 ? {} : { provider },
				...reasoning === void 0 ? {} : { reasoning }
			};
		}
		/**
		* Normalize a `session/modelCatalog` reply into picker rows: one row per model
		* of every provider group, keyed by the qualified route an execution pins.
		* @param value - the raw catalog reply.
		* @returns the rows, empty when the reply is unreadable.
		*/
		function modelOptionsFromCatalog(value) {
			let options = [], groups = record(value)?.groups;
			for (let entry of Array.isArray(groups) ? groups : []) {
				let group = record(entry);
				if (group === void 0) continue;
				let provider = text(group.id) ?? text(group.provider);
				for (let item of Array.isArray(group.models) ? group.models : []) {
					let model = record(item);
					if (model === void 0) continue;
					let row = rowOf(model, provider, !0);
					row !== void 0 && options.push(row);
				}
			}
			return options;
		}
		/**
		* Normalize the flat `llm/discoverModels` list into picker rows. That reply
		* names models only, so every row leaves the reasoning capability unknown.
		* @param value - the raw discovery list.
		* @returns the rows, empty when the list is unreadable.
		*/
		function modelOptionsFromDiscoveredModels(value) {
			let options = [];
			for (let item of Array.isArray(value) ? value : []) {
				let model = record(item);
				if (model === void 0) continue;
				let row = rowOf(model, void 0, !1);
				row !== void 0 && options.push(row);
			}
			return options;
		}
		/**
		* The display form of one model row: the model name first, then the provider
		* that publishes it, joined by " · ".
		*
		* Two providers publishing one model name are two different routes, so the
		* provider belongs in the label — otherwise the picker offers two identical
		* rows and the operator cannot tell which route a card would pin. A row
		* without a provider (the flat discovery fallback names models only) keeps
		* its bare name, and a row that carries no name of its own shows the model
		* part of its own qualified route, so the provider is never printed twice.
		* @param model - the roster row.
		* @returns the label every model picker row and every collapsed summary shows.
		*/
		function modelDisplayLabel(model) {
			let provider = model.provider === void 0 || model.provider === "" ? void 0 : model.provider, name = model.name !== void 0 && model.name !== "" ? model.name : provider !== void 0 && model.id.startsWith(provider + "/") ? model.id.slice(provider.length + 1) : model.id;
			return provider === void 0 ? name : name + " · " + provider;
		}
		/**
		* The picker rows of a model roster: the qualified `provider/model` route as
		* the value a pin stores, and the shared display form as the label, so two
		* providers offering one model name stay distinguishable.
		* @param models - the roster rows.
		* @returns the choice rows, in roster order.
		*/
		function modelChoiceRows(models) {
			return models.map((model) => ({
				value: model.id,
				label: modelDisplayLabel(model)
			}));
		}
		/**
		* The capability row the roster publishes for one model route.
		* @returns undefined when no model is pinned, or the roster does not describe
		* the pinned one — an unknown model is not the same as a model without
		* reasoning.
		*/
		function reasoningOfModel(models, modelId) {
			if (modelId !== "") return models.find((item) => item.id === modelId)?.reasoning;
		}
		/**
		* The effort ids the picker offers for a model, in catalog order.
		* @returns an empty list when the model is unpinned, unknown, declares no
		* reasoning, or publishes no selectable level.
		*/
		function reasoningEffortsFor(models, modelId) {
			let reasoning = reasoningOfModel(models, modelId);
			return reasoning?.supported === !0 ? [...reasoning.efforts ?? []] : [];
		}
		/** Whether the effort picker may be operated: a pinned model with declared, selectable levels. */
		function reasoningPickerEnabled(models, modelId) {
			return reasoningEffortsFor(models, modelId).length > 0;
		}
		/**
		* The effort to keep when the picked model changes. Only a model that declares
		* its levels can invalidate one: a model the roster cannot describe keeps the
		* stored value, because the roster has no grounds to call it invalid.
		* @param effort - the effort currently stored/selected ('' = follow the default).
		* @returns the effort to keep.
		*/
		function reconcileReasoningEffort(models, modelId, effort) {
			if (effort === "") return "";
			let reasoning = reasoningOfModel(models, modelId);
			return reasoning === void 0 ? modelId === "" ? "" : effort : reasoning.efforts?.includes(effort) === !0 ? effort : "";
		}
		/**
		* The copy explaining why the picker is in its current state. One lookup for
		* both editors, so the create dialog and the detail page never drift apart.
		*/
		function reasoningHintKey(models, modelId) {
			return modelId === "" ? "exec.reasoning.hint.pickModel" : reasoningOfModel(models, modelId) === void 0 ? "exec.reasoning.hint.unknownModel" : reasoningPickerEnabled(models, modelId) ? "exec.reasoning.hint.inherit" : "exec.reasoning.hint.noEfforts";
		}
		// src/client/board/preset-roster.ts
		/**
		* Read the agent-preset roster of one deployment. The caller passes the
		* namespace resolved inside its scoped inject, so a host that serves no such
		* namespace never reaches here; a host that serves it answers `ok: false`
		* instead, which leaves the caller's options untouched.
		* @param remote - the `remote.agentPresets` namespace.
		* @returns the roster, or a failed read the caller ignores.
		*/
		async function readPresetRoster(remote) {
			let response = await remote.list();
			return response.ok ? {
				ok: !0,
				presets: response.value.presets
			} : {
				ok: !1,
				presets: []
			};
		}
		/**
		* Normalize one roster into the picker rows the UI consumes. A preset that
		* cannot compose a session keeps its `broken` reason: the pickers show it and
		* disable it, so a missing preset never looks like a missing roster.
		* @param presets - the roster rows.
		* @returns the picker options.
		*/
		function presetOptionsFromRoster(presets) {
			return presets.map((preset) => ({
				id: preset.id,
				name: preset.name,
				description: preset.description,
				broken: preset.broken,
				isDefault: preset.isDefault
			}));
		}
		// src/client/main-session.ts
		/**
		* Resolve the Session the main view currently shows.
		*
		* Reads the catalog's rows rather than a per-id retain-info source: ownership
		* counts ride the list snapshot, so this neither allocates observers nor opens
		* history, and a subscription to the list still fires when the selection moves.
		* @param byId - the session catalog's rows (`SessionListState.byId`), when available.
		* @returns the main-view session id, or undefined when the main view shows none.
		*/
		function mainViewSessionId(byId) {
			if (byId != null) {
				for (let row of Object.values(byId)) if (row !== void 0 && (row.retainedBy?.mainView ?? 0) > 0) return row.id;
			}
		}
		// src/core/execution-summary.ts
		/**
		* What one execution left behind: the text of its last assistant message,
		* recorded on the execution record next to the verdict it belongs to.
		*
		* A settled execution used to carry only a verdict, so a parent card could see
		* that a subtask succeeded without ever seeing what it produced, and had to
		* guess or redo the work. The card's own content cannot answer that: card
		* content is the plan and freezes at the first execution
		* (`canEditTaskContent`), so the closing words of a run are recorded on the
		* execution record instead.
		*
		* Pure (no cordis, no runtime imports) so the settlement path is unit-testable
		* without a session, and so a text-less run degrades to "no field" rather than
		* to an empty string.
		*/
		/**
		* Bound one summary, keeping its tail: the closing paragraphs carry the
		* conclusion a reader is after, and the omitted opening is announced instead of
		* silently dropped. Mirrors the evidence reader's tail bound.
		*/
		function truncateExecutionSummary(text, limit = 4e3) {
			if (text.length <= limit) return text;
			let notice = "[truncated " + String(text.length - limit) + " chars] ";
			return notice.length >= limit ? text.slice(-limit) : notice + text.slice(-(limit - notice.length));
		}
		/**
		* Repair one persisted or reported summary.
		*
		* A summary is informational, so an unreadable one is dropped on its own rather
		* than costing the execution (or the task row) it hangs on. A hand-edited
		* overlong text is bounded on the way in, so no reader ever holds more than the
		* limit.
		*/
		function normalizeExecutionSummary(value) {
			if (typeof value != "object" || !value) return;
			let row = value;
			if (typeof row.text != "string" || typeof row.seq != "number" || !Number.isFinite(row.seq)) return;
			let text = row.text.trim();
			if (text !== "") return {
				text: truncateExecutionSummary(text),
				seq: row.seq
			};
		}
		/** Marker replacing every sensitive match. */
		let SECTION_KEYS = /* @__PURE__ */ new Map([
			["目标:", "goal"],
			["进度:", "progress"],
			["下一步:", "next"]
		]), SECTION_ORDER = [
			"goal",
			"progress",
			"next"
		], SECTION_NAMES = {
			goal: "目标",
			progress: "进度",
			next: "下一步"
		}, SENSITIVE_PATTERNS = [
			/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
			/Bearer\s+[A-Za-z0-9._~+\/=:-]{8,}/gi,
			/sk-[A-Za-z0-9_-]{8,}/g,
			/ghp_[A-Za-z0-9]{20,}/g,
			/glpat-[A-Za-z0-9_-]{15,}/g,
			/xox[bpars]-[A-Za-z0-9-]{10,}/g,
			/AKIA[0-9A-Z]{16}/g
		];
		function fail(code, message) {
			return {
				ok: !1,
				error: {
					code,
					message
				}
			};
		}
		function utf8Bytes(text) {
			return new TextEncoder().encode(text).length;
		}
		/** Redact sensitive patterns to the marker; reports whether any hit occurred. */
		function redactSensitive(text) {
			let out = text, redacted = !1;
			for (let pattern of SENSITIVE_PATTERNS) pattern.test(out) && (redacted = !0, out = out.replace(pattern, "[REDACTED]")), pattern.lastIndex = 0;
			return {
				text: out,
				redacted
			};
		}
		/**
		* True when any line of the text starts with "/" (a DSH command line).
		* Leading horizontal whitespace before the slash counts too: a frozen
		* body line like `  /kill` is still a command, not prose.
		*/
		function hasSlashCommandLines(text) {
			return text.split(/\r?\n/).some((line) => /^[ \t]+\//.test(line) || line.startsWith("/"));
		}
		/**
		* Sanitize a structured freeze snapshot (the create/update action payload):
		* shape check, slash-command taint rejection, sensitive redaction, and the
		* per-field byte cap - the same gate parseFreezeRequest applies to
		* free-text freeze requests, exposed for the action data plane (issue #4).
		* @param value - the freeze object carried by an action or read back from disk.
		* @param extraKeys - keys allowed alongside goal/progress/next (e.g. the
		*   protocol redacted flag, the ledger frozenAt stamp) and preserved verbatim
		*   when present; their validation stays with the caller.
		*/
		function sanitizeFreezeSnapshot(value, extraKeys = []) {
			let bad = (code, message) => ({
				ok: !1,
				error: {
					code,
					message
				}
			});
			if (typeof value != "object" || !value || Array.isArray(value)) return bad("invalid-freeze", "冻结快照必须是 goal/progress/next 字符串对象");
			let record = value, allowed = [
				"goal",
				"progress",
				"next",
				...extraKeys
			];
			if (!Object.keys(record).every((key) => allowed.includes(key))) return bad("invalid-freeze", "冻结快照包含未知字段");
			for (let key of SECTION_ORDER) if (typeof record[key] != "string") return bad("invalid-freeze", "冻结快照字段 " + SECTION_NAMES[key] + " 必须是字符串");
			for (let key of SECTION_ORDER) if (hasSlashCommandLines(record[key])) return bad("dsh-command-line", "冻结文本的" + SECTION_NAMES[key] + "包含以 / 开头的命令行，整体拒绝");
			let redacted = !1, snapshot = {
				goal: "",
				progress: "",
				next: ""
			};
			for (let key of SECTION_ORDER) {
				let result = redactSensitive(record[key]);
				snapshot[key] = result.text, redacted ||= result.redacted;
			}
			for (let key of SECTION_ORDER) if (utf8Bytes(snapshot[key]) > 8192) return bad("field-too-large", "冻结快照字段 " + SECTION_NAMES[key] + " 超过 8 KiB 上限");
			let extras = {};
			for (let key of extraKeys) key in record && (extras[key] = record[key]);
			return {
				ok: !0,
				snapshot: {
					goal: snapshot.goal,
					progress: snapshot.progress,
					next: snapshot.next
				},
				redacted,
				extras
			};
		}
		/**
		* Parse the freeze-request format: a <<<FREEZE ... >>>FREEZE block whose body
		* is 目标: / 进度: / 下一步: section headers, each followed by body lines.
		* The gate applies before returning: slash-command taint rejects the whole
		* request, sensitive patterns are redacted to markers, and each field is
		* capped at FREEZE_FIELD_BYTE_LIMIT UTF-8 bytes.
		*/
		function parseFreezeRequest(input) {
			let beginIndex = input.indexOf("<<<FREEZE");
			if (beginIndex === -1) return fail("missing-block", "未找到冻结请求块（需要 <<<FREEZE ... >>>FREEZE）");
			let bodyStart = beginIndex + 9, endIndex = input.indexOf(">>>FREEZE", bodyStart);
			if (endIndex === -1) return fail("unterminated-block", "冻结请求块未闭合（缺少 >>>FREEZE）");
			let block = input.slice(bodyStart, endIndex), raw = /* @__PURE__ */ new Map(), current;
			for (let line of block.split(/\r?\n/)) {
				let key = SECTION_KEYS.get(line);
				if (key !== void 0) {
					if (raw.has(key)) return fail("duplicate-section", `重复的段落标题：${SECTION_NAMES[key]}`);
					raw.set(key, []), current = key;
				} else current !== void 0 && raw.get(current).push(line);
			}
			let snapshot = {
				goal: "",
				progress: "",
				next: ""
			};
			for (let key of SECTION_ORDER) {
				if (!raw.has(key)) return fail("missing-section", `冻结请求缺少段落：${SECTION_NAMES[key]}`);
				let lines = raw.get(key);
				for (; lines.length > 0 && lines[lines.length - 1].trim() === "";) lines.pop();
				snapshot[key] = lines.join("\n");
			}
			for (let key of SECTION_ORDER) if (hasSlashCommandLines(snapshot[key])) return fail("dsh-command-line", `冻结文本的${SECTION_NAMES[key]}包含以 / 开头的命令行，整体拒绝`);
			let redacted = !1;
			for (let key of SECTION_ORDER) {
				let result = redactSensitive(snapshot[key]);
				snapshot[key] = result.text, redacted ||= result.redacted;
			}
			for (let key of SECTION_ORDER) if (utf8Bytes(snapshot[key]) > 8192) return fail("field-too-large", `冻结快照字段 ${SECTION_NAMES[key]} 超过 8 KiB 上限`);
			return {
				ok: !0,
				snapshot: {
					goal: snapshot.goal,
					progress: snapshot.progress,
					next: snapshot.next
				},
				warnings: redacted ? ["redacted"] : []
			};
		}
		/**
		* Fail-safe baseline for the confirmation gate: what it falls back to when the
		* deployment pins no baseline of its own and the Host's default permission
		* preset cannot be read. Every elevation above it stays gated.
		*/
		let PERMISSION_RANK = /* @__PURE__ */ new Map([
			["read-only", 0],
			["workspace-write", 1],
			["danger-full-access", 2]
		]);
		function byteLength(value) {
			return new TextEncoder().encode(value).length;
		}
		/**
		* Gate a handover bundle from the wire or disk: exact keys, string targets
		* under the byte cap, a known permission, and a bounded string reference
		* list. Returns the sanitized bundle, or undefined when rejected.
		*/
		function sanitizeHandover(value) {
			if (typeof value != "object" || !value || Array.isArray(value)) return;
			let bundle = value;
			if (!Object.keys(bundle).every((key) => [
				"workspaceId",
				"mode",
				"permission",
				"references"
			].includes(key)) || !Array.isArray(bundle.references) || bundle.references.length > 32) return;
			let total = 0;
			for (let reference of bundle.references) {
				if (typeof reference != "string" || reference === "") return;
				let size = byteLength(reference);
				if (size > 512 || (total += size, total > 8192)) return;
			}
			for (let key of ["workspaceId", "mode"]) {
				let target = bundle[key];
				if (target !== void 0 && (typeof target != "string" || byteLength(target) > 256)) return;
			}
			if (bundle.permission !== void 0 && !isTaskPermission(bundle.permission)) return;
			let workspaceId = bundle.workspaceId, mode = bundle.mode;
			return {
				...typeof workspaceId == "string" ? { workspaceId } : {},
				...typeof mode == "string" ? { mode } : {},
				...bundle.permission === void 0 ? {} : { permission: bundle.permission },
				references: [...bundle.references]
			};
		}
		/** The permission an execution session would actually run under. */
		function effectivePermission(task) {
			return task.handover?.permission ?? task.permission;
		}
		/** Whether a binding's permission is elevated above the session default. */
		function exceedsSessionDefault(permission, sessionDefault) {
			return permission !== void 0 && (PERMISSION_RANK.get(permission) ?? -1) > (PERMISSION_RANK.get(sessionDefault) ?? -1);
		}
		/**
		* The confirmation-gate predicate: an elevated permission without a human
		* confirmation stamp. Manual run/rerun and cron must refuse such a card.
		*/
		function requiresPermissionConfirmation(task, sessionDefault = "read-only") {
			return exceedsSessionDefault(effectivePermission(task), sessionDefault) && task.permissionConfirmedAt === void 0;
		}
		Array.from({ length: 20 }, (_, index) => String.fromCharCode(65 + index));
		/** Quality attempts spent by this cycle. */
		function qualityAttempts(verification) {
			return verification === void 0 ? [] : verification.attempts.filter((attempt) => attempt.stage === "quality");
		}
		/** Anomaly attempts spent by this cycle. */
		function exceptionAttempts(verification) {
			return verification === void 0 ? [] : verification.attempts.filter((attempt) => attempt.stage === "exception");
		}
		/**
		* Invalid acceptances spent by this cycle: a veto whose required evidence was
		* missing, unlocatable, or aimed at the empty-work baseline. They are NOT
		* quality verdicts, so they never close the cycle and never fail the card; the
		* bound is what keeps an evidence-free judge from re-running forever.
		*/
		function invalidAttempts(verification) {
			return verification === void 0 ? [] : verification.attempts.filter((attempt) => attempt.stage === "invalid");
		}
		/** Whether this cycle still has invalid-acceptance budget left. */
		function hasInvalidBudget(verification) {
			return invalidAttempts(verification).length < 2;
		}
		/** The quality attempt that passed, when one did. */
		function passedAttempt(verification) {
			return qualityAttempts(verification).find((attempt) => attempt.passed);
		}
		/** Whether this cycle still has quality budget left. */
		function hasQualityBudget(verification) {
			return qualityAttempts(verification).length < 2;
		}
		/** Derived board phase of one execution's acceptance. */
		function verificationPhase(verification) {
			return verification === void 0 || verification.contract.enabled === !1 || verification.applicability !== "enforced" ? "off" : verification.failedReason === void 0 ? passedAttempt(verification) === void 0 ? verification.inFlight === !0 ? "verifying" : qualityAttempts(verification).length === 0 ? hasInvalidBudget(verification) ? "executing" : "invalid" : hasQualityBudget(verification) ? "repairing" : "failed" : "passed" : "failed";
		}
		/** Whether an unknown value carries every field a persisted attempt needs. */
		function readAttempt(value) {
			if (typeof value != "object" || !value) return;
			let row = value;
			if (typeof row.index != "number" || typeof row.at != "number" || row.stage !== "quality" && row.stage !== "exception" && row.stage !== "budget" && row.stage !== "invalid" || typeof row.passed != "boolean" || typeof row.score != "number" || !Number.isFinite(row.score) || typeof row.baseline != "number" || !Number.isFinite(row.baseline) || !Array.isArray(row.criteria)) return;
			let criteria = [];
			for (let entry of row.criteria) {
				if (typeof entry != "object" || !entry) return;
				let criterion = entry;
				if (typeof criterion.id != "string" || typeof criterion.name != "string" || typeof criterion.score != "number" || !Number.isFinite(criterion.score) || typeof criterion.baseline != "number" || !Number.isFinite(criterion.baseline) || typeof criterion.threshold != "number" || !Number.isFinite(criterion.threshold)) return;
				criteria.push({
					id: criterion.id,
					name: criterion.name,
					score: criterion.score,
					baseline: criterion.baseline,
					threshold: criterion.threshold,
					passed: criterion.passed === !0
				});
			}
			let usage = row.usage;
			if (typeof usage != "object" || !usage) return;
			let usageRow = usage;
			if (typeof usageRow.calls != "number" || typeof usageRow.inputTokens != "number" || typeof usageRow.outputTokens != "number" || typeof usageRow.reasoningTokens != "number") return;
			let evidence = row.evidence;
			if (typeof evidence != "object" || !evidence) return;
			let evidenceRow = evidence;
			if (typeof evidenceRow.chars != "number" || typeof evidenceRow.omittedCharacters != "number" || typeof evidenceRow.entries != "number" || typeof evidenceRow.hash != "string") return;
			let route = row.route;
			if (typeof route != "object" || !route) return;
			let routeRow = route;
			if (typeof routeRow.provider != "string" || typeof routeRow.model != "string" || routeRow.reasoningEffort !== void 0 && typeof routeRow.reasoningEffort != "string") return;
			let findings = (Array.isArray(row.findings) ? row.findings : []).filter((item) => typeof item == "string").slice(0, 12).map((item) => clipRead(item, 400)), criterionFindings = [];
			if (Array.isArray(row.criterionFindings)) {
				if (row.criterionFindings.length > 12) return;
				for (let entry of row.criterionFindings) {
					let finding = readCriterionFinding(entry);
					if (finding === void 0) return;
					criterionFindings.push(finding);
				}
			}
			let invalidReason = row.invalidReason;
			if (invalidReason === void 0 || invalidReason === "missing-finding" || invalidReason === "unlocatable-quote" || invalidReason === "baseline-finding" || invalidReason === "vacuous-finding" || invalidReason === "insufficient-evidence") return {
				index: row.index,
				at: row.at,
				stage: row.stage,
				passed: row.passed,
				score: row.score,
				baseline: row.baseline,
				criteria,
				findings,
				usage: {
					calls: usageRow.calls,
					inputTokens: usageRow.inputTokens,
					outputTokens: usageRow.outputTokens,
					reasoningTokens: usageRow.reasoningTokens,
					...usageRow.usageIncomplete === !0 ? { usageIncomplete: !0 } : {}
				},
				evidence: {
					chars: evidenceRow.chars,
					omittedCharacters: evidenceRow.omittedCharacters,
					entries: evidenceRow.entries,
					hash: evidenceRow.hash,
					...typeof evidenceRow.workspaceFiles == "number" && Number.isFinite(evidenceRow.workspaceFiles) ? { workspaceFiles: evidenceRow.workspaceFiles } : {},
					...typeof evidenceRow.fromSeq == "number" ? { fromSeq: evidenceRow.fromSeq } : {},
					...typeof evidenceRow.toSeq == "number" ? { toSeq: evidenceRow.toSeq } : {}
				},
				route: {
					provider: routeRow.provider,
					model: routeRow.model,
					...routeRow.reasoningEffort === void 0 ? {} : { reasoningEffort: routeRow.reasoningEffort }
				},
				channel: "explicit-tag",
				rounds: typeof row.rounds == "number" ? row.rounds : 2,
				...typeof row.error == "string" ? { error: row.error } : {},
				...criterionFindings.length === 0 ? {} : { criterionFindings },
				...typeof invalidReason == "string" ? { invalidReason } : {}
			};
		}
		/**
		* Bound one persisted finding's text to what the acceptance itself would have
		* written.
		*
		* The reader is the only other door into the ledger: a hand-edited or
		* corrupted document could otherwise carry a megabyte of prose in a field the
		* writer caps at a few hundred characters, and every later render, audit
		* summary and cleanup pass would pay for it. Clipping on READ (never rejecting)
		* keeps the block usable and its capacity bounded: the acceptance-only material
		* the cleanup removes is bounded by construction on both sides.
		* @param value - the raw persisted text.
		* @param max - the cap the writer applies to that field.
		* @returns the bounded text.
		*/
		function clipRead(value, max) {
			return value.length <= max ? value : value.slice(0, max);
		}
		/**
		* Repair one persisted structured finding, or undefined when it is unusable.
		* A malformed finding drops the WHOLE acceptance block (fail closed): a
		* persisted veto that cannot be read back could otherwise be counted as
		* evidence it no longer holds.
		*/
		function readCriterionFinding(value) {
			if (typeof value != "object" || !value) return;
			let row = value;
			if (typeof row.criterionId != "string" || row.criterionId === "" || typeof row.requirement != "string" || typeof row.observation != "string" || typeof row.gap != "string" || typeof row.quote != "string" || row.criterionId.length > 64) return;
			let location = row.location;
			if (location === "task" || location === "trajectory" || location === "workspace" || location === "baseline" || location === "unknown") return {
				criterionId: row.criterionId,
				requirement: clipRead(row.requirement, 400),
				observation: clipRead(row.observation, 400),
				gap: clipRead(row.gap, 400),
				quote: clipRead(row.quote, 600),
				location,
				...typeof row.action == "string" ? { action: clipRead(row.action, 400) } : {}
			};
		}
		/**
		* Repair a persisted acceptance block, or drop it.
		*
		* Deliberately fail-soft on the FIELD and fail-closed on the VERDICT: a block
		* that does not parse is dropped (the execution keeps its own record, and the
		* board then treats the execution as unverified), while a block that does parse
		* keeps every recorded attempt verbatim. Dropping a malformed block can only
		* make the board MORE strict, never less.
		* @param value - the persisted value.
		* @returns the repaired block, or undefined when it is unusable.
		*/
		function normalizeVerification(value) {
			if (typeof value != "object" || !value || Array.isArray(value)) return;
			let row = value, contract = row.contract;
			if (typeof contract != "object" || !contract || Array.isArray(contract)) return;
			let contractRow = contract;
			if (typeof contractRow.enabled != "boolean" || contractRow.modelSource !== "inherit" && contractRow.modelSource !== "explicit" || typeof contractRow.threshold != "number" || !Number.isFinite(contractRow.threshold) || contractRow.preset !== "coding") return;
			let route;
			if (contractRow.route !== void 0) {
				let routeRow = contractRow.route;
				if (typeof routeRow != "object" || !routeRow || typeof routeRow.provider != "string" || typeof routeRow.model != "string" || routeRow.reasoningEffort !== void 0 && typeof routeRow.reasoningEffort != "string") return;
				route = {
					provider: routeRow.provider,
					model: routeRow.model,
					...routeRow.reasoningEffort === void 0 ? {} : { reasoningEffort: routeRow.reasoningEffort }
				};
			}
			if (contractRow.requestedEffort !== void 0 && typeof contractRow.requestedEffort != "string") return;
			let effortFallback;
			if (contractRow.effortFallback !== void 0) {
				let fallback = contractRow.effortFallback;
				if (typeof fallback != "object" || !fallback || typeof fallback.requested != "string" || fallback.resolved !== void 0 && typeof fallback.resolved != "string") return;
				effortFallback = {
					requested: fallback.requested,
					...fallback.resolved === void 0 ? {} : { resolved: fallback.resolved }
				};
			}
			let applicability = row.applicability;
			if (applicability !== "enforced" && applicability !== "disabled" && applicability !== "skipped" && applicability !== "goal-unavailable" && applicability !== "team-member" && applicability !== "goal-disabled") return;
			let attempts = [];
			if (!Array.isArray(row.attempts)) return;
			for (let entry of row.attempts) {
				let attempt = readAttempt(entry);
				if (attempt === void 0) return;
				attempts.push(attempt);
			}
			if (typeof row.failedReason == "string" && row.failedReason === "") return;
			let cleanup = readCleanupRecord(row.cleanup);
			if (row.cleanup === void 0 || cleanup !== void 0) return {
				contract: {
					enabled: contractRow.enabled,
					modelSource: contractRow.modelSource,
					...route === void 0 ? {} : { route },
					...contractRow.requestedEffort === void 0 ? {} : { requestedEffort: contractRow.requestedEffort },
					...effortFallback === void 0 ? {} : { effortFallback },
					preset: "coding",
					threshold: contractRow.threshold
				},
				attempts,
				...row.inFlight === !0 ? { inFlight: !0 } : {},
				applicability,
				...typeof row.failedReason == "string" ? { failedReason: row.failedReason } : {},
				...typeof row.failedAt == "number" && Number.isFinite(row.failedAt) ? { failedAt: row.failedAt } : {},
				...cleanup === void 0 ? {} : { cleanup }
			};
		}
		/**
		* Repair the persisted cleanup record, or undefined when it is unusable. The
		* record is the audit trail the UI reads to tell "the judge gave its evidence
		* and it was cleaned up" apart from "the judge produced no evidence at all",
		* so a malformed one drops the whole block (fail closed).
		*/
		function readCleanupRecord(value) {
			if (typeof value != "object" || !value) return;
			let row = value;
			if (row.state !== "pending" && row.state !== "cleaned" && row.state !== "failed" || typeof row.attempts != "number" || !Number.isInteger(row.attempts) || row.attempts < 0 || typeof row.startedAt != "number" || !Number.isFinite(row.startedAt) || row.cleanedAt !== void 0 && (typeof row.cleanedAt != "number" || !Number.isFinite(row.cleanedAt)) || row.lastError !== void 0 && typeof row.lastError != "string" || !Array.isArray(row.audit)) return;
			let audit = [];
			for (let entry of row.audit) {
				let parsed = readAuditRecord(entry);
				if (parsed === void 0) return;
				audit.push(parsed);
			}
			return {
				state: row.state,
				attempts: row.attempts,
				startedAt: row.startedAt,
				...typeof row.cleanedAt == "number" ? { cleanedAt: row.cleanedAt } : {},
				...typeof row.lastError == "string" ? { lastError: row.lastError } : {},
				audit
			};
		}
		/** Repair one persisted audit credential, or undefined when it is unusable. */
		function readAuditRecord(value) {
			if (typeof value != "object" || !value) return;
			let row = value;
			if (row.stage !== "quality" && row.stage !== "exception" && row.stage !== "budget" && row.stage !== "invalid" || typeof row.passed != "boolean" || typeof row.at != "number" || !Number.isFinite(row.at) || typeof row.score != "number" || !Number.isFinite(row.score) || typeof row.baseline != "number" || !Number.isFinite(row.baseline) || !Array.isArray(row.criteria)) return;
			let criteria = [];
			for (let entry of row.criteria) {
				if (typeof entry != "object" || !entry) return;
				let criterion = entry;
				if (typeof criterion.id != "string" || typeof criterion.name != "string" || typeof criterion.score != "number" || !Number.isFinite(criterion.score) || typeof criterion.baseline != "number" || !Number.isFinite(criterion.baseline) || typeof criterion.threshold != "number" || !Number.isFinite(criterion.threshold)) return;
				criteria.push({
					id: criterion.id,
					name: criterion.name,
					score: criterion.score,
					baseline: criterion.baseline,
					threshold: criterion.threshold,
					passed: criterion.passed === !0
				});
			}
			if (typeof row.evidenceHash != "string") return;
			let route = row.route;
			if (typeof route != "object" || !route) return;
			let routeRow = route;
			if (typeof routeRow.provider != "string" || typeof routeRow.model != "string") return;
			let usage = row.usage;
			if (typeof usage != "object" || !usage) return;
			let usageRow = usage;
			if (typeof usageRow.calls == "number" && typeof usageRow.inputTokens == "number" && typeof usageRow.outputTokens == "number" && typeof usageRow.reasoningTokens == "number") return {
				stage: row.stage,
				passed: row.passed,
				at: row.at,
				score: row.score,
				baseline: row.baseline,
				criteria,
				evidenceHash: row.evidenceHash,
				route: {
					provider: routeRow.provider,
					model: routeRow.model,
					...typeof routeRow.reasoningEffort == "string" ? { reasoningEffort: routeRow.reasoningEffort } : {}
				},
				...typeof row.error == "string" ? { error: row.error } : {},
				...typeof row.findingSummary == "string" ? { findingSummary: row.findingSummary } : {},
				usage: {
					calls: usageRow.calls,
					inputTokens: usageRow.inputTokens,
					outputTokens: usageRow.outputTokens,
					reasoningTokens: usageRow.reasoningTokens,
					...usageRow.usageIncomplete === !0 ? { usageIncomplete: !0 } : {}
				}
			};
		}
		/** Sum the attempts of one execution. */
		function verificationTotals(verification) {
			let totals = {
				quality: 0,
				exceptions: 0,
				invalid: 0,
				calls: 0,
				inputTokens: 0,
				outputTokens: 0,
				reasoningTokens: 0,
				usageIncomplete: !1
			};
			if (verification === void 0) return totals;
			for (let attempt of verification.attempts) attempt.stage === "quality" ? totals.quality += 1 : attempt.stage === "invalid" ? totals.invalid += 1 : totals.exceptions += 1, totals.calls += attempt.usage.calls, totals.inputTokens += attempt.usage.inputTokens, totals.outputTokens += attempt.usage.outputTokens, totals.reasoningTokens += attempt.usage.reasoningTokens, attempt.usage.usageIncomplete === !0 && (totals.usageIncomplete = !0);
			return totals;
		}
		/** Split a qualified `provider/model` route; undefined when it is not one. */
		function parseModelRoute(qualified) {
			let raw = qualified?.trim() ?? "";
			if (raw === "") return;
			let slash = raw.indexOf("/");
			if (slash <= 0 || slash === raw.length - 1) return;
			let provider = raw.slice(0, slash).trim(), model = raw.slice(slash + 1).trim();
			if (provider !== "" && model !== "") return {
				provider,
				model
			};
		}
		/** Look one exact route up in the catalog. */
		function declaredModel(catalog, route) {
			for (let group of catalog?.groups ?? []) {
				if (group.id !== route.provider) continue;
				let found = group.models.find((model) => model.id === route.model);
				if (found !== void 0) return found;
			}
		}
		/**
		* Resolve the acceptance configuration into the contract one execution freezes.
		*
		* "Inherit host" means the host's own model catalog default, never the card's
		* pinned execution model. An explicitly configured reasoning effort is sent
		* ONLY when the target model's adapter declares it: an unsupported value is
		* dropped instead of being passed through, and the fallback to the target
		* model's own default is recorded so the settings card and the report can show
		* exactly what will be sent.
		* @param settings - the live configuration.
		* @param catalog - the host model catalog, when this cohort serves one.
		* @param threshold - acceptance threshold to freeze.
		* @returns the contract.
		*/
		function resolveContract(settings, catalog, threshold = .65) {
			let configured = settings.model.trim(), explicit = parseModelRoute(configured), fallbackRoute = catalog?.default, route = explicit ?? (fallbackRoute === void 0 ? void 0 : {
				provider: fallbackRoute.provider,
				model: fallbackRoute.model
			}), modelSource = explicit === void 0 ? "inherit" : "explicit";
			configured !== "" && explicit === void 0 && "" + configured;
			let requestedEffort = settings.reasoningEffort.trim(), declared = route === void 0 ? void 0 : declaredModel(catalog, route), declaredDefault = declared?.reasoning?.defaultEffort, reasoningEffort, effortFallback;
			return requestedEffort === "" ? reasoningEffort = explicit === void 0 ? fallbackRoute?.reasoningEffort === void 0 ? declaredDefault : fallbackRoute.reasoningEffort : declaredDefault : (declared?.reasoning?.efforts ?? []).some((effort) => effort.id === requestedEffort) ? reasoningEffort = requestedEffort : (reasoningEffort = declaredDefault, effortFallback = {
				requested: requestedEffort,
				...declaredDefault === void 0 ? {} : { resolved: declaredDefault }
			}), {
				enabled: settings.enabled,
				modelSource,
				...route === void 0 ? {} : { route: {
					provider: route.provider,
					model: route.model,
					...reasoningEffort === void 0 ? {} : { reasoningEffort }
				} },
				...requestedEffort === "" ? {} : { requestedEffort },
				...effortFallback === void 0 ? {} : { effortFallback },
				preset: "coding",
				threshold
			};
		}
		/**
		* Structural row check with the status left unvalidated (see {@link parseLedger}).
		* The `schedule` field is deliberately NOT checked here: a malformed schedule
		* never drops the task row — {@link normalizeSchedule} repairs or drops the
		* schedule alone.
		*/
		function isTaskRecordShape(value) {
			if (typeof value != "object" || !value) return !1;
			let record = value;
			if (typeof record.id != "string" || record.id === "" || typeof record.title != "string" || typeof record.description != "string" || typeof record.prompt != "string" || typeof record.createdAt != "number" || typeof record.updatedAt != "number" || record.parentId !== void 0 && typeof record.parentId != "string" || record.workspaceId !== void 0 && typeof record.workspaceId != "string" || record.mode !== void 0 && typeof record.mode != "string" || record.reasoningEffort !== void 0 && typeof record.reasoningEffort != "string" || record.permission !== void 0 && typeof record.permission != "string" || record.integrations !== void 0 && (typeof record.integrations != "object" || record.integrations === null || Array.isArray(record.integrations)) || record.hidden !== void 0 && typeof record.hidden != "boolean" || record.attachments !== void 0 && !Array.isArray(record.attachments) || record.reuseSession !== void 0 && typeof record.reuseSession != "boolean" || record.goalRun !== void 0 && typeof record.goalRun != "boolean" || record.skipVerification !== void 0 && typeof record.skipVerification != "boolean" || !Array.isArray(record.executions)) return !1;
			for (let execution of record.executions) {
				if (typeof execution != "object" || !execution) return !1;
				let entry = execution;
				if (typeof entry.id != "string" || entry.sessionId !== void 0 && typeof entry.sessionId != "string" || typeof entry.startedAt != "number" || entry.endedAt !== void 0 && typeof entry.endedAt != "number" || entry.result !== void 0 && entry.result !== "succeeded" && entry.result !== "failed" && entry.result !== "cancelled" || entry.error !== void 0 && typeof entry.error != "string" || entry.initiatedBy !== void 0 && typeof entry.initiatedBy != "string" || entry.frozenBy !== void 0 && typeof entry.frozenBy != "string" || entry.frozenAt !== void 0 && typeof entry.frozenAt != "number" || entry.external !== void 0 && typeof entry.external != "boolean" || entry.verification !== void 0 && normalizeVerification(entry.verification) === void 0) return !1;
			}
			return !0;
		}
		/** Normalize an unknown persisted status back into the closed status union. */
		function normalizeStatus(status) {
			return isTaskStatus(status) ? status : "todo";
		}
		/** A persisted ms timestamp, kept only when it is a usable finite number. */
		function optionalInstant(value) {
			return typeof value == "number" && Number.isFinite(value) ? value : void 0;
		}
		/** A persisted positive-integer run cap, or undefined for unlimited/repair. */
		function optionalRunCap(value) {
			return typeof value == "number" && Number.isInteger(value) && value >= 1 ? value : void 0;
		}
		/** A persisted stop reason, kept only when it names a reason this build knows. */
		function optionalStopReason(value) {
			return typeof value == "string" && SCHEDULE_STOP_REASONS.includes(value) ? value : void 0;
		}
		/**
		* Repair a persisted schedule rule. Both modes are repaired field by field and
		* a rule that carries no usable plan is dropped (the task row survives):
		* a recurring rule without a well-formed 5-field cron, or a one-shot without a
		* finite planned instant. A rule written before `mode` existed is a cron rule.
		*/
		function normalizeSchedule(schedule) {
			if (typeof schedule != "object" || !schedule) return;
			let rule = schedule, timeZone = typeof rule.timeZone == "string" && isValidTimeZone(rule.timeZone) ? rule.timeZone : void 0, runCountValue = rule.runCount, runCount = typeof runCountValue == "number" && Number.isInteger(runCountValue) && runCountValue >= 0 ? runCountValue : 0, endedAt = optionalInstant(rule.endedAt), endedReason = optionalStopReason(rule.endedReason), skippedAt = optionalInstant(rule.skippedAt), skippedReason = optionalStopReason(rule.skippedReason), common = {
				enabled: rule.enabled === !0,
				...timeZone === void 0 ? {} : { timeZone },
				nextRunAt: optionalInstant(rule.nextRunAt),
				lastTriggeredAt: optionalInstant(rule.lastTriggeredAt),
				runCount,
				...endedAt === void 0 ? {} : { endedAt },
				...endedReason === void 0 ? {} : { endedReason },
				...skippedAt === void 0 ? {} : { skippedAt },
				...skippedReason === void 0 ? {} : { skippedReason }
			};
			if (rule.mode === "once") {
				let at = optionalInstant(rule.at);
				return at === void 0 ? void 0 : {
					...common,
					mode: "once",
					at
				};
			}
			if (typeof rule.cron != "string" || rule.cron.trim() === "" || !isValidCron(rule.cron)) return;
			let maxRuns = optionalRunCap(rule.maxRuns);
			return {
				...common,
				mode: "cron",
				cron: rule.cron,
				...maxRuns === void 0 ? {} : { maxRuns }
			};
		}
		/**
		* Repair a persisted freeze snapshot: shape + gate re-check (slash taint,
		* redaction idempotence, byte cap); a malformed or tainted snapshot is
		* dropped (undefined) rather than dropping the whole task row, mirroring
		* the schedule repair policy.
		*/
		function normalizeFreeze(value) {
			let result = sanitizeFreezeSnapshot(value, [
				"frozenAt",
				"redacted",
				"frozenBy"
			]);
			if (!result.ok) return;
			let frozenAt = result.extras.frozenAt;
			if (typeof frozenAt != "number" || !Number.isFinite(frozenAt) || result.extras.redacted !== void 0 && result.extras.redacted !== !0) return;
			let frozenBy = result.extras.frozenBy;
			if (frozenBy === void 0 || typeof frozenBy == "string" && frozenBy !== "") return {
				goal: result.snapshot.goal,
				progress: result.snapshot.progress,
				next: result.snapshot.next,
				frozenAt,
				...result.redacted || result.extras.redacted === !0 ? { redacted: !0 } : {},
				...frozenBy === void 0 ? {} : { frozenBy }
			};
		}
		/**
		* Repair a persisted handover bundle: shape re-check through the same gate
		* as the wire path; a malformed bundle is dropped rather than dropping the
		* task row (mirroring the schedule/freeze repair policy).
		*/
		function normalizeHandover(value) {
			if (typeof value != "object" || !value) return;
			let { bundledAt, ...rest } = value, bundle = sanitizeHandover(rest);
			if (bundle !== void 0 && typeof bundledAt == "number" && Number.isFinite(bundledAt)) return {
				...bundle,
				bundledAt
			};
		}
		/** Parse + validate a persisted ledger document; invalid rows are dropped. */
		function parseLedger(raw) {
			if (raw === null) return [];
			let parsed;
			try {
				parsed = JSON.parse(raw);
			} catch (error) {
				return console.error("[dsh-task-board] persisted task ledger is not valid JSON; starting empty", error), [];
			}
			if (!Array.isArray(parsed)) return console.error("[dsh-task-board] persisted task ledger is not an array; starting empty"), [];
			let tasks = [];
			for (let row of parsed) {
				if (!isTaskRecordShape(row)) {
					console.warn("[dsh-task-board] dropping invalid task row from persisted ledger", row);
					continue;
				}
				let task = {
					...row,
					status: normalizeStatus(row.status)
				};
				task.schedule = normalizeSchedule(row.schedule), task.parentId = normalizeTargetId(row.parentId), task.executions = task.executions.map((execution) => ({
					...execution,
					runGroupId: normalizeTargetId(execution.runGroupId),
					ownResult: isExecutionOutcome(execution.ownResult) ? execution.ownResult : void 0,
					ownError: typeof execution.ownError == "string" ? execution.ownError : void 0,
					summary: normalizeExecutionSummary(execution.summary),
					verification: normalizeVerification(execution.verification),
					rework: normalizeExecutionRework(execution.rework),
					external: execution.external === !0 || void 0
				})), task.workspaceId = normalizeTargetId(row.workspaceId), task.mode = normalizeTargetId(row.mode), task.reasoningEffort = normalizeTargetId(row.reasoningEffort), task.archivedAt = typeof row.archivedAt == "number" && Number.isFinite(row.archivedAt) ? row.archivedAt : void 0, task.permission = isTaskPermission(row.permission) ? row.permission : void 0, task.reuseSession = row.reuseSession === !0 || void 0, task.goalRun = row.goalRun === !0 || void 0, task.skipVerification = row.skipVerification === !0 || void 0, task.freeze = normalizeFreeze(row.freeze), task.handover = normalizeHandover(row.handover), task.tags = normalizeTags(row.tags), task.permissionConfirmedAt = typeof row.permissionConfirmedAt == "number" && Number.isFinite(row.permissionConfirmedAt) ? row.permissionConfirmedAt : void 0, task.integrations = normalizeTaskIntegrations(row.integrations), task.attachments = normalizeAttachments(row.attachments), task.hidden = row.hidden === !0 || void 0, tasks.push(task);
			}
			return tasks;
		}
		/** localStorage-backed store (the browser backend). */
		var LocalStorageTaskStore = class {
			key;
			storage;
			events;
			/**
			* @param key - storage key for the ledger document.
			* @param storage - storage backend (defaults to the global localStorage; tests inject fakes).
			* @param events - storage-event target for cross-tab notifications (defaults
			*   to the browser global; undefined in non-browser runtimes, where the
			*   subscription becomes a no-op).
			*/
			constructor(key = "dsh.taskBoard.v1", storage = globalThis.localStorage, events = typeof globalThis.addEventListener == "function" ? globalThis : void 0) {
				this.key = key, this.storage = storage, this.events = events;
			}
			load() {
				if (this.storage === void 0) return [];
				try {
					return parseLedger(this.storage.getItem(this.key));
				} catch (error) {
					return console.error("[dsh-task-board] task ledger read failed; starting empty", error), [];
				}
			}
			save(tasks) {
				if (this.storage !== void 0) try {
					this.storage.setItem(this.key, JSON.stringify(tasks));
				} catch (error) {
					console.error("[dsh-task-board] task ledger write failed (persistence skipped)", error);
				}
			}
			clear() {
				if (this.storage !== void 0) try {
					this.storage.removeItem(this.key);
				} catch (error) {
					console.error("[dsh-task-board] task ledger clear failed", error);
				}
			}
			/**
			* Cross-tab change subscription (see {@link TaskStore.subscribeExternal}).
			* The browser fires the storage event in every OTHER tab of the same origin
			* when one tab writes; a null key means the whole storage was cleared. Both
			* cases reload the ledger here; unrelated keys are ignored.
			*/
			subscribeExternal(listener) {
				if (this.events === void 0) return () => {};
				let onStorage = (event) => {
					(event.key === null || event.key === this.key) && listener();
				};
				return this.events.addEventListener("storage", onStorage), () => {
					this.events?.removeEventListener("storage", onStorage);
				};
			}
		};
		// src/client/apply-guard.ts
		/** Claims the plugin apply slot. Returns true when this call won the slot. */
		function claimTaskboardApply() {
			return globalThis.__dshTaskboardApplied !== !0 && (globalThis.__dshTaskboardApplied = !0, !0);
		}
		/**
		* Releases the claim. Called from the client fiber cleanup so that a
		* hot-reloaded bundle (the loader unloads the old plugin fiber and invokes
		* the rebuilt one in the same page) can claim again instead of being
		* silently dropped.
		*/
		function releaseTaskboardApply() {
			globalThis.__dshTaskboardApplied = void 0;
		}
		// src/client/locales.ts
		/**
		* Task-board copy: zh-first dictionaries with an English fallback, selected
		* by the document language. Kept dependency-free (no dsh locale service) so
		* the DOM-injected entry row and the standalone board tree share one tiny
		* lookup.
		*/
		/** zh dictionary (key-set source of truth). */
		let zh = {
			"entry.label": "任务看板",
			"entry.description": "在当前会话右侧打开完整任务看板。",
			"board.title": "任务看板",
			"board.close": "返回会话",
			"board.new": "新建任务",
			"board.search": "筛选任务…",
			"board.empty": "这个状态还没有任务",
			"board.filterAll": "全部",
			"board.archive": "归档",
			"board.archiveView": "归档 ({count})",
			"board.backToBoard": "返回看板",
			"archive.empty": "没有已归档的任务",
			"board.status": "状态",
			"board.status.backlog": "待规划",
			"board.status.todo": "待办",
			"board.status.running": "进行中",
			"board.status.done": "已完成",
			"board.status.failed": "已失败",
			"board.runs": "次执行",
			"board.pending": "正在提交",
			"board.created": "创建于",
			"board.hostError": "Host 操作失败：{error}",
			"board.hostError.notMounted": "任务看板的后台接口没有挂载：宿主没有加载这个插件（可能未安装、未启用，或该行启动失败）。重启 DSH 服务后再试",
			"board.hostError.ledgerLocked": "任务看板的账本已被另一个 DSH 进程占用（占用者 pid {pid}），本实例没有注册后台接口：关闭那个 DSH 实例，或等它退出后再点重试——反复重启本实例无效（宿主原因：{detail}）",
			"board.hostError.degraded": "任务看板这一行在启动时降级，后台接口没有注册（宿主原因：{detail}）",
			"board.hostError.unauthorized": "登录状态已失效，请刷新页面后重试",
			"board.hostError.forbidden": "当前环境未通过同源校验：桌面外壳或反向代理可能未传递浏览器标记，也没有携带宿主认证凭据",
			"board.hostError.locked": "任务看板的后台数据被占用：{detail}",
			"board.hostError.timeout": "后台 {seconds} 秒内没有响应，请稍后重试",
			"board.hostError.unreachable": "连接不上本机 DSH 服务，请确认它仍在运行",
			"board.hostError.unexpected": "后台返回了无法识别的响应（HTTP {status}）",
			"board.project": "项目",
			"board.projectAll": "全部项目",
			"board.projectNew": "新建项目…",
			"board.projectNewPath": "项目目录（宿主上的绝对路径）",
			"board.projectNewPathPlaceholder": "例如 C:\\work\\my-project 或 /home/me/project",
			"board.projectCreate": "创建项目",
			"board.projectCreateFailed": "创建项目失败：{error}",
			"new.aiParse": "AI 解析",
			"new.aiParseHint": "把从别处复制的一段话粘进来，让模型整理成标题、描述和执行 Prompt；解析结果只填进下面的表单，你可以先改再创建。",
			"new.aiParsePlaceholder": "粘贴要变成任务的内容…",
			"new.aiParseModel": "解析用模型",
			"new.aiParseRun": "解析并填入",
			"new.aiParseCancel": "取消解析",
			"new.aiParseEmpty": "先粘贴一段内容再解析",
			"new.aiParseNoModel": "这个部署还没有可用的模型，请先在 DSH 里配置模型提供商，或换一个模型再试",
			"new.aiParseUnavailable": "后台没有解析接口可用，重启 DSH 服务后再试",
			"new.aiParseTimeout": "模型 {seconds} 秒内没有返回结果，请重试或换一个更快的模型",
			"new.aiParseFailed": "解析失败：{error}",
			"board.retryHost": "重试连接 Host",
			"board.hostMeta": "Host 时区 {timeZone} · revision {revision}",
			"new.section.parse": "AI 解析",
			"new.section.content": "任务内容",
			"new.section.labels": "标签",
			"new.section.attachments": "附件",
			"new.section.execution": "执行设置",
			"new.section.run": "运行方式",
			"new.section.handover": "交接与续跑",
			"new.section.schedule": "定时运行",
			"new.summary.none": "未设置",
			"new.summary.labelCount": "{count} 个标签",
			"new.summary.attachmentCount": "{count} 个附件",
			"new.summary.filled": "已填写",
			"new.summary.scheduleOff": "未启用",
			"new.summary.multiRound": "多轮 /goal",
			"new.summary.singleRound": "单轮",
			"new.title": "标题",
			"new.titlePlaceholder": "一句话描述要做什么",
			"new.description": "描述",
			"new.descriptionPlaceholder": "补充背景、范围与验收（可选）",
			"new.prompt": "执行 Prompt",
			"new.promptPlaceholder": "发给 agent 的完整指令（留空则使用标题）",
			"new.submit": "创建",
			"new.createAndRun": "创建并执行",
			"new.cancel": "取消",
			"new.required": "标题不能为空",
			"new.freeze": "冻结快照（可选）",
			"new.freezePlaceholder": "粘贴会话输出的 <<<FREEZE … >>>FREEZE 冻结块，解析为目标/进度/下一步（可选）",
			"detail.freeze": "冻结快照",
			"detail.freeze.goal": "目标",
			"detail.freeze.progress": "进度",
			"detail.freeze.next": "下一步",
			"detail.freeze.frozenAt": "冻结于 {time}",
			"detail.freeze.frozenBy": "来源会话 {session}",
			"detail.freeze.redacted": "冻结文本命中敏感模式，已自动替换为 [REDACTED]；接手前请人工复核。",
			"card.frozen": "冻结",
			"new.handover": "交接包引用（可选）",
			"new.handoverPlaceholder": "每行一个文档/脚本引用；填写后，上面选择的钉住三元组（工作区/模式/权限）会作为交接包附加到卡片",
			"detail.handover": "交接包",
			"detail.handover.bundledAt": "打包于 {time}",
			"detail.handover.references": "引用",
			"new.tags": "标签（可选）",
			"new.tagsHint": "标签用于卡片徽章与顶栏筛选；填了「执行提示」的行会在每次执行前注入 Prompt，留空则只作展示。",
			"new.tagName": "标签名",
			"new.tagNamePlaceholder": "例如：工作",
			"new.tagPrompt": "执行提示（可选）",
			"new.tagPromptPlaceholder": "例如：产物归档到 02-工作/",
			"new.tagAdd": "添加标签",
			"new.tagRemove": "移除标签 {name}",
			"new.attachments": "附件",
			"new.attachmentsHint": "拖放、粘贴或选择文件；文件在保存卡片时才上传。图片会随执行一起送给模型，普通文件以只读路径交给执行会话。",
			"new.attachments.drop": "把文件拖到这里，或直接粘贴",
			"new.attachments.pick": "选择文件",
			"new.attachments.remove": "移除附件 {name}",
			"new.attachments.limitCount": "每张卡片最多 {count} 个附件",
			"new.attachments.limitImages": "这个部署每条消息最多接收 {count} 张图片",
			"new.attachments.limitImageBytes": "图片总大小超过部署上限 {size}",
			"new.attachments.limitSize": "{name} 超过单个附件上限 {size}",
			"new.attachments.limitTotal": "附件总大小超过上限 {size}",
			"new.attachments.unavailable": "这个部署没有提供附件存储，无法上传附件",
			"new.attachments.uploading": "上传中",
			"detail.attachments": "附件",
			"detail.attachments.removeHint": "移除附件只会删掉卡片上的引用；Host 存储里的文件不会被物理删除。",
			"board.tagFilter": "按标签筛选",
			"board.tagFilterClear": "清除标签筛选",
			"board.tagEmpty": "没有同时带这些标签的任务",
			"board.tagManage": "管理标签",
			"tags.title": "标签管理",
			"tags.hint": "标签是顶栏筛选与卡片徽章的来源。重命名会写到所有卡片上（与已有同名标签合并），删除会从全部任务（含已归档）上移除；任务本身不受影响。",
			"tags.empty": "当前没有任何标签在使用。",
			"tags.usage": "{count} 个任务",
			"tags.rename": "重命名",
			"tags.renameLabel": "重命名标签 {name}",
			"tags.delete": "删除",
			"tags.deleteTitle": "删除标签",
			"tags.deleteConfirm": "从 {count} 个任务上移除标签「{name}」？该标签的执行提示会一并移除，任务本身不受影响。",
			"tags.deleteOk": "删除",
			"tags.save": "保存",
			"tags.mergeHint": "将合并进已有标签「{name}」",
			"tags.renameFailed": "重命名未被接受。",
			"tags.deleteFailed": "删除未被接受。",
			"tags.cleanupHint": "任务数少于阈值、且携带它的任务全部处于已完成或已失败时，这些标签会一次清理掉。删除不可撤销，任务本身不受影响。",
			"tags.help": "标签管理说明",
			"tags.cleanupThreshold": "任务数少于",
			"tags.cleanup": "清理",
			"tags.cleanupEmpty": "没有符合条件的标签。",
			"tags.cleanupTitle": "清理标签",
			"tags.cleanupConfirm": "将清除 {count} 个标签：{names}（括号内是携带该标签的任务数）。这些标签的执行提示会一并移除；删除不可撤销，任务本身不受影响。",
			"tags.cleanupOk": "清理",
			"tags.cleanupFailed": "{count} 个标签未能清除。",
			"tags.done": "完成",
			"detail.permissionPending": "权限待确认：本卡有效权限（{permission}）高于会话默认，手动执行与定时调度都会被拒绝，需人工确认后才能运行。",
			"detail.permissionConfirm": "确认权限绑定",
			"detail.permissionConfirmed": "已确认权限绑定 · {time}",
			"detail.title": "任务详情",
			"detail.edit": "编辑",
			"detail.editTags": "编辑标签",
			"detail.duplicate": "复制为新任务",
			"detail.duplicateAndEdit": "修改并新建副本",
			"detail.more": "更多操作",
			"detail.moveTo": "移动到…",
			"detail.close": "关闭",
			"edit.title": "编辑任务",
			"edit.save": "保存",
			"new.duplicateTitle": "新建任务（副本）",
			"new.archiveOriginal": "创建后归档原任务",
			"detail.prompt": "执行 Prompt",
			"detail.description": "描述",
			"detail.expand": "展开全文",
			"detail.collapse": "收起",
			"detail.execution": "执行记录",
			"detail.execution.showAll": "显示全部 {count} 条",
			"detail.execution.summary": "{count} 次 · 最近 {time} · {result}",
			"detail.noExecution": "尚未执行",
			"detail.run": "执行",
			"detail.rerun": "重新执行",
			"detail.delete": "删除",
			"detail.archive": "归档",
			"detail.restore": "恢复",
			"detail.archivedAt": "已归档 · {time}",
			"detail.viewSession": "查看会话",
			"detail.noSession": "暂无会话",
			"detail.executionStarted": "已启动",
			"detail.execution.initiator": "发起会话 {session}",
			"detail.execution.external": "Host 之外完成：{agent}",
			"detail.executionEnded": "已结束",
			"detail.result.succeeded": "成功",
			"detail.result.failed": "失败",
			"detail.result.cancelled": "已取消",
			"detail.result.running": "进行中",
			"delete.title": "删除任务",
			"delete.confirm": "确定删除「{name}」吗？删除后不可恢复。",
			"delete.ok": "删除",
			"delete.cancel": "取消",
			"status.move.backlog": "移到待规划",
			"status.move.todo": "移到待办",
			"status.move.running": "移到进行中",
			"status.move.done": "移到已完成",
			"status.move.failed": "移到已失败",
			"exec.error.noWorkspace": "这张卡没有指定工作区，请先在卡片上选择工作区",
			"exec.error.promptRejected": "Prompt 被拒绝",
			"run.failed": "执行失败：{error}",
			"time.justNow": "刚刚",
			"detail.schedule": "定时运行",
			"detail.schedule.enable": "启用定时执行",
			"detail.schedule.cron": "Cron 表达式",
			"detail.schedule.presets": "预设",
			"detail.schedule.preset.daily9": "每天 09:00",
			"detail.schedule.preset.hourly": "每小时",
			"detail.schedule.preset.tenMin": "每 10 分钟",
			"detail.schedule.preset.weeklyMon9": "每周一 09:00",
			"detail.schedule.nextRun": "下次运行",
			"detail.schedule.lastTriggered": "上次触发",
			"detail.schedule.invalid": "Cron 表达式无效",
			"detail.schedule.notScheduled": "尚未排程",
			"detail.schedule.dueSoon": "即将运行",
			"detail.schedule.timeZone": "时区",
			"detail.schedule.timeZoneHost": "Host 时区（{timeZone}）",
			"detail.schedule.timeZoneHostUnknown": "Host 时区（未知）",
			"detail.schedule.timeZoneHint": "Cron 的墙上时间按此时区解读；夏令时跳变会跳过不存在的时刻，重复的时刻只触发一次。",
			"detail.schedule.timeZoneSearch": "搜索时区…",
			"detail.schedule.timeZoneNone": "没有匹配的时区",
			"detail.schedule.nextRunOverdue": "已逾期 {duration}",
			"detail.schedule.duration.days": "{count} 天",
			"detail.schedule.duration.hours": "{count} 小时",
			"detail.schedule.duration.minutes": "{count} 分钟",
			"detail.schedule.duration.seconds": "{count} 秒",
			"detail.schedule.mode": "调度方式",
			"detail.schedule.mode.cron": "循环",
			"detail.schedule.mode.once": "单次",
			"detail.schedule.at": "执行时间",
			"detail.schedule.atHint": "按所选时区解读的计划时刻；必须是未来时间。",
			"detail.schedule.atInvalid": "请选择未来的有效时间",
			"detail.schedule.plannedAt": "计划时间",
			"detail.schedule.zoneOnceHint": "所选时刻按此时区解读。",
			"detail.schedule.maxRuns": "次数上限",
			"detail.schedule.maxRunsUnlimited": "不限次数",
			"detail.schedule.maxRunsValue": "最多 {count} 次",
			"detail.schedule.maxRunsCustom": "自定义",
			"detail.schedule.maxRunsInvalid": "次数上限必须是正整数",
			"detail.schedule.runs": "已执行 {done}/{total} 次",
			"detail.schedule.runsUnlimited": "已执行 {done} 次",
			"detail.schedule.remaining": "剩余 {count} 次",
			"detail.schedule.cancel": "关闭调度",
			"detail.schedule.summary.off": "未启用",
			"detail.schedule.summary.on": "已启用 · 下次 {next}",
			"detail.schedule.summary.onFull": "已启用 · {plan} · 下次 {next}",
			"detail.schedule.summary.planOnce": "单次 {time}",
			"detail.schedule.summary.planCron": "循环 {cron}",
			"detail.schedule.ended": "调度已结束：{reason}",
			"detail.schedule.skipped": "上次跳过：{reason}",
			"detail.schedule.stop.fired": "单次计划已执行",
			"detail.schedule.stop.limit": "已达次数上限",
			"detail.schedule.stop.no-target": "计划已无可执行时刻",
			"detail.schedule.stop.missed": "错过执行时刻，已跳过",
			"detail.schedule.stop.busy": "触发时任务正在运行，已跳过",
			"detail.schedule.stop.permission": "权限待人工确认，已跳过",
			"detail.schedule.stop.launch-failed": "启动失败未创建执行，次数已退回",
			"card.scheduled": "定时",
			"card.scheduledOnce": "单次",
			"new.workspace": "工作区",
			"new.agentPreset": "Agent 预设",
			"new.permission": "权限",
			"new.model": "模型",
			"exec.workspace.recent": "最近使用（默认）",
			"exec.mode.inherit": "继承（部署默认）",
			"exec.mode.inheritWith": "继承（部署默认：{preset}）",
			"exec.mode.builtinGroup": "内置预设",
			"exec.mode.customGroup": "自定义预设",
			"preset.builtin.standard": "标准",
			"preset.builtin.ptc": "PTC（程序化工具调用）",
			"preset.builtin.minimal": "极简",
			"preset.builtin.cordis": "Cordis",
			"exec.mode.defaultSuffix": "（默认）",
			"exec.mode.brokenSuffix": "（不可用）",
			"exec.mode.removed": "（已移除）",
			"exec.permission.default": "会话默认",
			"exec.permission.inheritParent": "继承父任务（{permission}）",
			"exec.permission.read-only": "只读",
			"exec.permission.workspace-write": "工作区可写",
			"exec.permission.danger-full-access": "完全访问",
			"exec.model.default": "宿主默认（agent-default-model）",
			"exec.model.unknown": "（未知模型/回退默认）",
			"exec.reasoning": "思考档位",
			"exec.reasoning.inherit": "沿用模型/宿主默认",
			"exec.reasoning.unknown": "（未知档位）",
			"exec.reasoning.hint.pickModel": "先选择要钉住的模型，才能设置它的思考档位。",
			"exec.reasoning.hint.unknownModel": "无法从当前名册确认该模型的可选档位；已保存的值原样保留。",
			"exec.reasoning.hint.noEfforts": "该模型没有可选的思考档位，始终沿用模型/宿主的默认值。",
			"exec.reasoning.hint.inherit": "留空即沿用该模型/宿主的默认档位。",
			"exec.reuseSession": "在同一对话继续",
			"exec.reuseSessionHint": "开启后，本任务的后续执行在上一次会话里继续（该会话空闲且仍存在时），不再每次新建对话；每次复用时都会重新应用上面钉住的权限与模型。",
			"exec.reuseSessionHint.short": "后续执行复用上一次的空闲会话",
			"exec.goalRun": "以 dsh 内置的 /goal 开始执行任务",
			"exec.goalRunHint": "默认关闭：勾选后执行时把任务目标作为持久目标交给 dsh 内置的 /goal，会话会自动续跑多轮，直到 agent 标记目标完成；看板在该目标真正结束后才结算本次执行。不勾选则只执行一轮普通对话。",
			"exec.goalRunHint.short": "多轮续跑，目标结束后才结算本次执行",
			"exec.goalRunGlobalOff": "全局总开关已关闭，勾选暂不生效",
			"exec.skipVerification": "跳过本任务的验收",
			"exec.skipVerificationHint": "默认关闭：勾选后本任务以 goal 形式执行时不再拦截 update_goal 标记完成，也不要求通过验收；执行记录会标注「该卡片跳过验收」。仅对之后新开的执行生效，验收总开关关闭时本项无意义。",
			"exec.skipVerificationHint.short": "本卡执行不做验收判定",
			"detail.executionSettings": "执行设置",
			"detail.settings.advanced": "高级设置",
			"detail.settings.summary.none": "全部关闭",
			"detail.settings.summary.reuseSession": "同一对话继续",
			"detail.settings.summary.goal": "/goal 执行",
			"detail.settings.summary.skipVerification": "跳过验收",
			"exec.hint": "执行时生效：工作区决定执行会话落在哪个工作区；Agent 预设决定会话的组合（工具面与提示词段）；权限经 /permission 命令应用到会话。留空则继承部署默认。",
			"exec.hint.short": "留空继承部署默认，执行时生效",
			"settings.title": "任务看板",
			"settings.description": "任务编排、agent 播报与目标验收。",
			"settings.enabled": "总开关",
			"settings.enabledCardHint": "播报、睡眠保护与子任务层级。",
			"settings.enabledHint": "关闭后隐藏侧边栏入口与看板视图，并注销 task_board_* agent 工具；开启时任何会话都可以通过这些工具读写看板、子任务与定时计划。",
			"settings.enabledHintBrief": "关掉后隐藏入口与看板视图，并注销 task_board_* 工具。",
			"settings.announceToAgent": "播报给 agent",
			"settings.announceToAgentHint": "开启：每条 agent 系统提示都会包含本看板的说明；关闭：不播报，agent 仅在用户主动提及时了解看板。",
			"settings.announceToAgentHintBrief": "每条系统提示都带上本看板说明。",
			"settings.preventIdleSleep": "阻止系统空闲睡眠",
			"settings.preventIdleSleepHint": "默认关闭。开启后，只要存在运行中的 DSH 会话、已启用的定时任务或会话状态尚未确认，Host 就阻止整机因空闲睡眠；屏幕仍可自动关闭。",
			"settings.preventIdleSleepHintBrief": "有会话在跑或计划已启用时，阻止整机空闲睡眠。",
			"settings.trustForwardedProxy": "信任反代转发的请求",
			"settings.trustForwardedProxyHint": "默认关闭。关闭时行为与没有这项设置完全一致：带 CF-Connecting-IP 或 X-Forwarded-For 的请求一律不当作本机请求。只有反代或隧道由你自己（运维）运行、并且它拨的是本机回环上游（127.0.0.1:<端口>）时才打开：此时这类请求仍必须带浏览器同源标记，显式跨站请求照旧拒绝。第三方托管的反向代理不要打开——它可以替你伪造这些标记。",
			"settings.trustForwardedProxyHintBrief": "只在自己的反代指向本机回环时开启。",
			"settings.powerBoundary": "合盖、休眠、关机或低电量不在保证范围内。",
			"settings.powerError": "最近一次电源保护错误：{error}",
			"settings.powerPhase": "保护状态",
			"settings.powerPlatform": "平台",
			"settings.powerRunning": "运行会话",
			"settings.powerSchedules": "已启用计划",
			"settings.powerUnknown": "未知",
			"settings.inherit": "继承",
			"settings.on": "开",
			"settings.off": "关",
			"settings.overridden": "已修改",
			"settings.reset": "恢复默认",
			"settings.notExposed": "这个版本的 DSH 没有开放任务看板的设置。",
			"settings.readOnly": "设置只读。",
			"settings.expand": "展开设置",
			"settings.collapse": "收起设置",
			"settings.saveFailed": "没有保存成功。",
			"settings.invalidNumber": "填一个数字，留空用默认值。",
			"settings.sessionPollSeconds": "会话轮询间隔（秒）",
			"settings.sessionPollSecondsHint": "默认 5 秒。仅在看板有需要核对的事情——运行中的卡片或未结算的执行——时才读取会话名册；两者都没有时不再轮询，Host 不会持续扫描持久化会话目录。取值 1–300 秒：间隔越短结算越快、Host 负载越高。",
			"settings.sessionPollSecondsHintBrief": "多久核对一次会话，越短结算越快。",
			"settings.maxSubtaskDepth": "子任务深度上限",
			"settings.maxSubtaskDepthHint": "默认 1：一个任务只允许一层子任务，子任务不能再创建或关联子任务。最大 3。它只决定一张卡下面能挂多深的子任务：执行一张卡始终只开它自己的一个会话，子任务由它自己按依赖顺序派发，所以层级深浅不改变一次执行开几个会话。",
			"settings.maxSubtaskDepthHintBrief": "子任务最多挂几层。",
			"settings.maxSubtaskDepthOption": "{depth} 层",
			"settings.runLaunchWidth": "并发启动上限",
			"settings.runLaunchWidthHint": "默认 3。多张卡片同时要执行时（手动执行、重新执行与到点定时一样），同一刻最多有这么多个执行被准入、创建会话并入队 Prompt，其余排队等待；每张卡的一次执行只开它自己一个会话，所以这个值不改变单卡的执行形态。默认值取自本仓「重型实施子代理并发 ≤ 3」的实测纪律。取值 1–16：越大启动越快，Host 的内存与 swap 压力越高。执行中修改只影响尚未入列的启动。",
			"settings.runLaunchWidthHintBrief": "同时最多几个执行开始建会话，其余排队。",
			"settings.spendBudgetTokens": "每日 token 上限",
			"settings.spendBudgetTokensHint": "默认 0，表示不设闸，行为与没有这项设置时完全一致（不读账本、不计数）。设为正整数后，今日已用 token 达到该值时：手动执行与重新执行被拒绝，调用方看到的拒绝文本就是原因；到点的定时执行把原因写进调度错误并跳过本次触发，不消耗计划次数，因此调高上限或跨过本地零点后下一次触发照常执行。计量单位是 token 而不是金额：使用账本只对 DeepSeek 官方路由计价，其他路由恒为 0。今日已用取自该账本按本地日期分桶的输入、缓存读写与输出之和，与「使用统计」面板的口径一致。",
			"settings.spendBudgetTokensHintBrief": "今日用量到顶后，手动执行被拒绝，定时触发跳过。",
			"settings.runBehaviorTitle": "运行行为",
			"settings.runBehaviorCardHint": "全局原生 /goal 执行开关（总开关，默认关闭）。",
			"settings.goalRunGlobal": "原生 /goal 执行",
			"settings.goalRunGlobalHint": "默认关闭。关闭时所有任务都按普通单回合执行，不调用 dsh 内置的 /goal；只有这里开启、且任务级「以 /goal 开始执行」被勾选时，才执行原生 /goal。任务级勾选始终可操作、也不会被这里的开关改写，总开关只决定它是否生效。开关按执行启动时冻结，只影响之后新开的执行。",
			"settings.goalRunGlobalHintBrief": "开启后执行才使用原生 /goal。",
			"settings.goalRunGlobalDisabledTaskOption": "全局「原生 /goal 执行」总开关已关闭：任务级选项仍可随时勾选或取消，但暂不生效，你保存的偏好也不会被改写；开启总开关后即按该偏好执行。本次执行按普通单回合进行，未执行 goal 验收。",
			"settings.goalVerificationTitle": "任务验收",
			"settings.goalVerification": "任务验收",
			"settings.goalVerificationCardHint": "验收开关、裁判模型与判据阈值。",
			"settings.goalVerificationHint": "默认打开：以 goal 形式执行的任务在 update_goal 标记完成前必须先通过一次验收（三项 coding 判据（本分区面向工程任务）、阈值 0.65、每项两轮且交换 A/B 位置，实际工作须胜过空工作基线）。首次不通过会把总分、逐项分数与可定位问题反馈给 agent 修复，同一执行最多两次验收；第二次仍不通过则本次执行判失败。仅作用于本插件以 goal 形式执行的任务，不影响普通聊天，也不影响显式 goalRun:false 的单回合任务。每次验收都会真实调用裁判模型并消耗额度。",
			"settings.goalVerificationHintBrief": "每项判据两轮，每次验收都会调用裁判模型。",
			"settings.goalVerificationModel": "验收模型",
			"settings.goalVerificationModelHint": "留空即继承宿主：使用宿主模型目录的默认路由，而不是任务卡钉住的执行模型。",
			"settings.goalVerificationModelHintBrief": "留空继承宿主默认路由，不跟随卡片钉住的执行模型。",
			"settings.goalVerificationModelInherit": "继承宿主（{model}）",
			"settings.goalVerificationModelInheritUnknown": "继承宿主（宿主未提供模型目录）",
			"settings.goalVerificationEffort": "推理强度",
			"settings.goalVerificationEffortHint": "留空即继承宿主默认档位。目标模型不支持所选档位时不会盲传：验收改用该模型自己的默认档位，并在下方标注回退。",
			"settings.goalVerificationEffortHintBrief": "留空继承宿主默认档位。目标模型不支持的档位会自动回退。",
			"settings.goalVerificationEffortInherit": "继承宿主（{effort}）",
			"settings.goalVerificationEffortInheritUnknown": "继承宿主（模型默认档位）",
			"settings.goalVerificationResolved": "实际解析后的验收配置",
			"settings.goalVerificationResolvedModel": "裁判模型：{model}",
			"settings.goalVerificationResolvedEffort": "推理强度：{effort}",
			"settings.goalVerificationResolvedNoEffort": "推理强度：不显式传参（用模型自身默认）",
			"settings.goalVerificationResolvedSource": "来源：{source}",
			"settings.goalVerificationSourceInherit": "继承宿主",
			"settings.goalVerificationSourceExplicit": "显式配置",
			"settings.goalVerificationResolvedPreset": "判据：coding（Specification Adherence / Output Match / Error Signal Detection），阈值 {threshold}",
			"settings.goalVerificationRouteMissing": "宿主未提供模型目录，无法解析验收模型：开启后 goal 任务的完成声明会被拒绝并记录为验收异常。",
			"settings.goalVerificationEffortFallback": "所选推理强度 {requested} 不被目标模型支持，已回退为 {resolved}。",
			"settings.goalVerificationEffortFallbackNone": "所选推理强度 {requested} 不被目标模型支持，已回退为该模型默认档位（不显式传参）。",
			"settings.goalVerificationModelInvalid": "配置的验收模型不是 provider/model 形式，已回退宿主默认。",
			"settings.cardDefaultsTitle": "新建卡片默认值",
			"settings.cardDefaultsCardHint": "新建对话框打开时预填的 Agent 预设、权限、模型与思考档位；留空即不设置，创建卡片的行为与未配置时完全一致。它们只是预填，不改变任何既有语义，新建的卡片仍可随时修改；思考档位默认值只在卡片最终钉住的模型就是这里的默认模型时才生效。",
			"settings.cardDefaultsCardBrief": "新建卡片预填的预设、权限、模型与思考档位。",
			"settings.cardDefaultModeHint": "留空不钉住任何值，新建卡片照旧继承部署默认预设。取值优先级为：新建对话框里的显式选择 > 复制源卡或父任务已钉住的值 > 这里的默认值；子任务沿用父卡已钉住的值。",
			"settings.cardDefaultModeHintBrief": "留空不预填，新建卡片照旧跟随部署默认预设。",
			"settings.cardDefaultPermissionHint": "留空为不设置（用会话默认）。高于会话默认权限基线的默认值仍只是预填：卡片执行前照旧需要人工确认。子任务从不沿用父卡的权限，只在父卡未钉住、且这里设置了默认值时才预填。",
			"settings.cardDefaultPermissionHintBrief": "留空为不设置。高于会话基线的默认值执行前仍需人工确认。",
			"settings.cardDefaultModelHint": "留空为宿主默认（agent-default-model）。对话框里的显式选择优先于源卡/父卡已钉住的值，后者优先于这里的默认值；自己选了模型的调用方不借用任何默认档位。",
			"settings.cardDefaultModelHintBrief": "留空即宿主默认模型，对话框里的显式选择始终优先。",
			"running.executing": "执行中",
			"running.verifying": "验收中",
			"running.repairing": "验收未通过修复中",
			"running.verificationPassed": "验收通过",
			"running.verificationFailed": "验收未通过",
			"running.verificationInvalid": "验收无效，等待处理",
			"verify.title": "验收报告",
			"verify.status.passed": "通过",
			"verify.status.failed": "未通过",
			"verify.status.exception": "异常",
			"verify.status.verifying": "验收中",
			"verify.status.pending": "待验收",
			"verify.status.off": "本次执行未启用验收",
			"verify.status.invalid": "验收无效",
			"verify.status.invalidHeld": "验收无效，等待人工处理",
			"verify.attemptInvalid": "第 {index} 次验收无效",
			"verify.invalidReason.missing-finding": "未达标的判据没有对应的结构化问题反馈",
			"verify.invalidReason.unlocatable-quote": "问题反馈引用的位置不存在于本次裁判所见的证据中",
			"verify.invalidReason.baseline-finding": "问题反馈指向空工作基线，而不是本次执行的工作",
			"verify.invalidReason.vacuous-finding": "问题反馈为空或空泛评价，没有说明实际观测与差异",
			"verify.invalidReason.insufficient-evidence": "裁判看到的证据不足（例如轨迹被截断），无法支撑否决",
			"verify.invalidReason.unknown": "未产生可用的质量判定",
			"verify.invalidCounts": "有效质量判定 {quality}/{max} · 无效验收 {invalid}/{maxInvalid} · 验收异常 {exceptions}/{max}",
			"verify.invalidDetail": "无效原因：{reason}",
			"verify.criterionFindings": "结构化问题反馈（判据 · 引用位置 · 实际引用）",
			"verify.criterionFinding": "{criterion} · {location}：“{quote}”",
			"verify.criterionFindingFull": "{criterion} · {location}：“{quote}” 要求：{requirement} 观测：{observation} 差异：{gap}",
			"verify.location.task": "任务要求",
			"verify.location.trajectory": "执行轨迹",
			"verify.location.workspace": "宿主记录的变更",
			"verify.location.baseline": "空工作基线（不构成否决证据）",
			"verify.location.unknown": "未标明位置",
			"verify.detailRemoved": "本条验收的详细材料已在通过并成功结算后自动清理（不是裁判未举证）。",
			"verify.cleanup.cleaned": "本次执行的验收专用详细材料已在通过并成功结算后自动清理；以下为保留的轻量审计凭据。",
			"verify.cleanup.pending": "验收专用详细材料待清理（将通过并结算后启动）。",
			"verify.cleanup.failed": "验收详细材料清理失败（已重试 {attempts} 次）：{error}；通过记录仍然有效，宿主重启后会补清。",
			"verify.cleanup.audit": "保留凭据：第 {index} 次 · {stage} · 分数 {score} · 证据哈希 {hash}",
			"verify.cleanup.stage.quality": "质量判定",
			"verify.cleanup.stage.invalid": "无效验收",
			"verify.cleanup.stage.exception": "验收异常",
			"verify.cleanup.stage.budget": "时间预算耗尽",
			"verify.summary": "总分 {score}（阈值 {threshold}）· 空工作基线 {baseline}",
			"verify.criteria": "逐项判据",
			"verify.criterion": "{name}：{score}（阈值 {threshold}）",
			"verify.rounds": "每项 {rounds} 轮，交换 A/B 位置后取平均",
			"verify.judge": "裁判模型 {model}（推理强度 {effort}）",
			"verify.judgeNoEffort": "裁判模型 {model}（推理强度：不显式传参）",
			"verify.judgeInherited": "裁判模型 {model}（继承宿主）",
			"verify.attempt": "第 {index} 次验收",
			"verify.attemptException": "第 {index} 次验收异常",
			"verify.counts": "质量验收 {quality}/{max} · 验收异常 {exceptions}/{max}",
			"verify.findings": "问题反馈",
			"verify.noFindings": "本次裁判没有报告可定位的问题",
			"verify.evidence": "证据范围：{chars} 字符 · {entries} 条轨迹 · 截断 {omitted} 字符",
			"verify.workspaceEvidence": "其中 {files} 个文件变更取自宿主自身观察",
			"verify.usage": "用量：请求 {calls} 次 · 输入 {input} · 输出 {output} · 推理 {reasoning} tokens",
			"verify.usageIncomplete": "（至少一次请求的用量未知，以上为下限）",
			"verify.finalFailure": "判定依据：{reason}",
			"verify.applicability.disabled": "本次执行启动时验收开关关闭，按原有回合判定结算。",
			"verify.applicability.goalUnavailable": "本次执行未成为 goal 执行（卡片未勾选「以 /goal 开始执行任务」，或 /goal 被拒绝/不可用），验收未强制执行。",
			"verify.applicability.skipped": "该任务卡勾选了「跳过验收」，本次执行未经验收判定。",
			"verify.applicability.teamMember": "团队执行成员：由 Lead 的团队汇总证据统一验收。",
			"verify.applicability.goalDisabled": "本次执行启动时全局「原生 /goal 执行」总开关关闭，按普通单回合执行：本次未执行 goal 验收，既不算已验收通过，也不因此判失败。",
			"verify.effortFallback": "推理强度回退：{requested} → {resolved}",
			"verify.thresholdValue": "{value}%",
			"detail.parent": "父任务",
			"detail.parent.open": "打开父任务",
			"detail.subtasks": "子任务",
			"detail.subtasks.empty": "还没有子任务",
			"detail.subtasks.add": "添加子任务",
			"detail.subtasks.link": "关联现有任务",
			"detail.subtasks.detach": "解除关联",
			"detail.subtasks.runningLock": "子任务正在执行，结算后才能解除关联或改挂父任务",
			"detail.subtasks.runHint": "执行本卡只会开本卡一个会话：它自己读取下面 {count} 个还没做完的子任务，按依赖顺序派发，完工后把子卡结论回填。还有未完成子任务时，执行会用梁神模式（liangshen）；预设缺失会直接拒绝执行。",
			"detail.subtasks.runHintSettled": "子任务都已做完，本次执行只会开本卡一个会话，不会再跑它们；想让哪张子卡再跑一次，把它移回待办列或单独执行。",
			"detail.subtasks.waiting": "等待子任务结算",
			"detail.subtasks.depthLimit": "当前子任务深度上限为 {depth} 层，子任务不能再创建或关联子任务。",
			"detail.subtasks.hostOnly": "连接 Host 后才能创建或关联子任务。",
			"new.subtaskTitle": "新建子任务",
			"new.subtaskInherit": "未单独选择的执行设置继承父任务（工作区、模式、权限、模型），可在此覆盖。",
			"link.subtask.title": "关联现有任务",
			"link.subtask.hint": "只能关联没有父任务的在看板任务；关联后它成为本任务的子任务。",
			"link.subtask.empty": "没有可关联的任务",
			"link.subtask.confirm": "关联",
			"card.subtask": "子任务",
			"card.subtasks": "{count} 子任务",
			"card.subtasksFailed": "{count} 失败",
			"card.subtasksRunning": "{count} 运行中",
			"card.subtasksBreakdown": "子任务 {total}：已完成 {done}，运行中 {running}，失败 {failed}",
			"card.result.succeeded": "最近成功",
			"card.result.failed": "最近失败",
			"card.result.cancelled": "最近取消",
			"card.declared": "手动结算",
			"card.declaredHint": "卡片所在列与最近一次执行结果不一致：该列由人工移动或外部系统（如 Issue 关闭）设置，而不是这次执行的结算。",
			"card.openSession": "打开最近执行的会话",
			"card.tagsLabel": "标签 {tags}",
			"card.time.created": "创建于 {time}",
			"card.time.started": "已运行 {time}",
			"card.time.settled": "结算于 {time}",
			"card.time.archived": "归档于 {time}",
			"card.time.updated": "更新于 {time}",
			"board.density.compact": "切换为紧凑卡片",
			"board.density.comfortable": "切换为完整卡片",
			"board.source.local": "本地任务",
			"board.group.today": "今天",
			"board.group.week": "近 7 天",
			"board.group.earlier": "更早",
			"board.group.expand": "展开 {count} 张",
			"board.group.collapse": "收起",
			"board.hideSubtasks": "隐藏子任务",
			"board.showSubtasks": "显示子任务",
			"board.subtaskFilterHint": "看板默认只显示父任务；搜索或按标签筛选时会自动展开子任务。",
			"settings.enabledTopic": "基础"
		}, en = {
			"entry.label": "Task Board",
			"entry.description": "Open the complete task board beside this session.",
			"board.title": "Task Board",
			"board.close": "Back to chat",
			"board.new": "New Task",
			"board.search": "Filter tasks…",
			"board.empty": "No tasks in this column",
			"board.filterAll": "All",
			"board.archive": "Archive",
			"board.archiveView": "Archived ({count})",
			"board.backToBoard": "Back to board",
			"archive.empty": "No archived tasks",
			"board.status": "Status",
			"board.status.backlog": "Backlog",
			"board.status.todo": "To Do",
			"board.status.running": "In Progress",
			"board.status.done": "Done",
			"board.status.failed": "Failed",
			"board.runs": "runs",
			"board.pending": "Submitting",
			"board.created": "Created",
			"board.hostError": "Host action failed: {error}",
			"board.hostError.notMounted": "The task board Host API is not mounted: the Host did not load this plugin (not installed, disabled, or its row failed to start). Restart the DSH service and try again",
			"board.hostError.ledgerLocked": "Another DSH process (pid {pid}) holds the task board ledger, so this instance registered no Host API: close that DSH instance, or wait for it to exit and retry. Restarting this instance cannot help (reason: {detail})",
			"board.hostError.degraded": "The task board row degraded during start, so its Host API was not registered: {detail}",
			"board.hostError.unauthorized": "This session is no longer signed in; reload the page and try again",
			"board.hostError.forbidden": "The request did not pass the same-origin fence: the desktop shell or reverse proxy may not have forwarded browser credentials",
			"board.hostError.locked": "The task board ledger is locked: {detail}",
			"board.hostError.timeout": "The Host did not answer within {seconds}s; try again shortly",
			"board.hostError.unreachable": "Cannot reach the local DSH service; make sure it is still running",
			"board.hostError.unexpected": "The Host returned an unrecognized response (HTTP {status})",
			"board.project": "Project",
			"board.projectAll": "All projects",
			"board.projectNew": "New project…",
			"board.projectNewPath": "Project directory (absolute path on the Host)",
			"board.projectNewPathPlaceholder": "e.g. C:\\work\\my-project or /home/me/project",
			"board.projectCreate": "Create project",
			"board.projectCreateFailed": "Could not create the project: {error}",
			"new.aiParse": "Parse with AI",
			"new.aiParseHint": "Paste text copied from somewhere else and let a model turn it into a title, description, and run prompt; the result only fills the form below, so you can edit it before creating the task.",
			"new.aiParsePlaceholder": "Paste the content to turn into a task…",
			"new.aiParseModel": "Model used for parsing",
			"new.aiParseRun": "Parse and fill",
			"new.aiParseCancel": "Cancel parsing",
			"new.aiParseEmpty": "Paste something to parse first",
			"new.aiParseNoModel": "This deployment has no model available; configure a model provider in DSH or pick another model",
			"new.aiParseUnavailable": "The Host has no parse endpoint; restart the DSH service and try again",
			"new.aiParseTimeout": "The model did not answer within {seconds}s; try again or pick a faster model",
			"new.aiParseFailed": "Parsing failed: {error}",
			"board.retryHost": "Retry Host connection",
			"board.hostMeta": "Host time zone {timeZone} · revision {revision}",
			"new.section.parse": "AI Parse",
			"new.section.content": "Task Content",
			"new.section.labels": "Tags",
			"new.section.attachments": "Attachments",
			"new.section.execution": "Execution Settings",
			"new.section.run": "Run Mode",
			"new.section.handover": "Handover",
			"new.section.schedule": "Scheduled Runs",
			"new.summary.none": "Not set",
			"new.summary.labelCount": "{count} tags",
			"new.summary.attachmentCount": "{count} attachments",
			"new.summary.filled": "Filled",
			"new.summary.scheduleOff": "Off",
			"new.summary.multiRound": "multi-round /goal",
			"new.summary.singleRound": "single round",
			"new.title": "Title",
			"new.titlePlaceholder": "What should be done, in one line",
			"new.description": "Description",
			"new.descriptionPlaceholder": "Background, scope, acceptance criteria (optional)",
			"new.prompt": "Run Prompt",
			"new.promptPlaceholder": "The full instruction sent to the agent (title is used when blank)",
			"new.submit": "Create",
			"new.createAndRun": "Create and run",
			"new.cancel": "Cancel",
			"new.required": "Title is required",
			"new.freeze": "Frozen snapshot (optional)",
			"new.freezePlaceholder": "Paste a <<<FREEZE ... >>>FREEZE block from a session; it parses into goal/progress/next (optional)",
			"detail.freeze": "Frozen snapshot",
			"detail.freeze.goal": "Goal",
			"detail.freeze.progress": "Progress",
			"detail.freeze.next": "Next",
			"detail.freeze.frozenAt": "Frozen at {time}",
			"detail.freeze.frozenBy": "Source session {session}",
			"detail.freeze.redacted": "Sensitive patterns were detected in the frozen text and replaced with [REDACTED]; review manually before resuming.",
			"card.frozen": "frozen",
			"new.handover": "Handover references (optional)",
			"new.handoverPlaceholder": "One doc/script reference per line; when filled, the pinned triplet picked above (workspace/mode/permission) is attached to the card as a handover bundle",
			"detail.handover": "Handover bundle",
			"detail.handover.bundledAt": "Bundled at {time}",
			"detail.handover.references": "References",
			"new.tags": "Tags (optional)",
			"new.tagsHint": "Tags drive the card badges and the board filter; a row with an execution hint is injected ahead of the prompt on every run, an empty one is display-only.",
			"new.tagName": "Tag name",
			"new.tagNamePlaceholder": "e.g. Work",
			"new.tagPrompt": "Execution hint (optional)",
			"new.tagPromptPlaceholder": "e.g. Archive artefacts under 02-work/",
			"new.tagAdd": "Add tag",
			"new.tagRemove": "Remove tag {name}",
			"new.attachments": "Attachments",
			"new.attachmentsHint": "Drag, paste, or pick files; they are uploaded when the card is saved. Images travel with the execution, plain files reach the session as read-only paths.",
			"new.attachments.drop": "Drop files here, or paste them",
			"new.attachments.pick": "Choose files",
			"new.attachments.remove": "Remove attachment {name}",
			"new.attachments.limitCount": "A card carries at most {count} attachments",
			"new.attachments.limitImages": "This deployment admits at most {count} images per message",
			"new.attachments.limitImageBytes": "The images exceed the deployment limit of {size}",
			"new.attachments.limitSize": "{name} exceeds the per-attachment limit of {size}",
			"new.attachments.limitTotal": "The attachments exceed the total limit of {size}",
			"new.attachments.unavailable": "This deployment serves no attachment storage, so nothing can be uploaded",
			"new.attachments.uploading": "uploading",
			"detail.attachments": "Attachments",
			"detail.attachments.removeHint": "Removing an attachment drops the reference on the card; the stored file itself is not physically deleted.",
			"board.tagFilter": "Filter by tag",
			"board.tagFilterClear": "Clear tag filter",
			"board.tagEmpty": "No task carries all of these tags",
			"board.tagManage": "Manage labels",
			"tags.title": "Label manager",
			"tags.hint": "Labels feed the board filter and the card badges. Renaming writes to every card (merging into a label that already exists), and deleting removes the label from every task including archived ones; the tasks themselves are untouched.",
			"tags.empty": "No labels are in use.",
			"tags.usage": "{count} tasks",
			"tags.rename": "Rename",
			"tags.renameLabel": "Rename the label {name}",
			"tags.delete": "Delete",
			"tags.deleteTitle": "Delete label",
			"tags.deleteConfirm": "Remove the label \"{name}\" from {count} task(s)? Its execution hint is removed with it; the tasks themselves are unaffected.",
			"tags.deleteOk": "Delete",
			"tags.save": "Save",
			"tags.mergeHint": "Merges into the existing label \"{name}\"",
			"tags.renameFailed": "The rename was not accepted.",
			"tags.deleteFailed": "The deletion was not accepted.",
			"tags.cleanupHint": "Labels carried by fewer tasks than the threshold, where every one of those tasks is done or failed, are cleared in one pass. Deletion cannot be undone; the tasks themselves are unaffected.",
			"tags.help": "Label manager help",
			"tags.cleanupThreshold": "Fewer than",
			"tags.cleanup": "Clear",
			"tags.cleanupEmpty": "No label matches.",
			"tags.cleanupTitle": "Clear labels",
			"tags.cleanupConfirm": "Clear {count} label(s): {names} (the number in brackets is how many tasks carry that label). Their execution hints are removed with them; deletion cannot be undone, and the tasks themselves are unaffected.",
			"tags.cleanupOk": "Clear",
			"tags.cleanupFailed": "{count} label(s) were not cleared.",
			"tags.done": "Done",
			"detail.permissionPending": "Permission pending confirmation: this card's effective permission ({permission}) is above the session default; manual runs and cron are refused until a human confirms.",
			"detail.permissionConfirm": "Confirm permission binding",
			"detail.permissionConfirmed": "Permission confirmed · {time}",
			"detail.title": "Task Detail",
			"detail.edit": "Edit",
			"detail.editTags": "Edit tags",
			"detail.duplicate": "Duplicate Task",
			"detail.duplicateAndEdit": "Edit as New Copy",
			"detail.more": "More actions",
			"detail.moveTo": "Move to…",
			"detail.close": "Close",
			"edit.title": "Edit Task",
			"edit.save": "Save",
			"new.duplicateTitle": "New Task (Copy)",
			"new.archiveOriginal": "Archive original task upon creation",
			"detail.prompt": "Run Prompt",
			"detail.description": "Description",
			"detail.expand": "Show more",
			"detail.collapse": "Show less",
			"detail.execution": "Execution History",
			"detail.execution.showAll": "Show all {count}",
			"detail.execution.summary": "{count} runs · latest {time} · {result}",
			"detail.noExecution": "Not executed yet",
			"detail.run": "Run",
			"detail.rerun": "Run Again",
			"detail.delete": "Delete",
			"detail.archive": "Archive",
			"detail.restore": "Restore",
			"detail.archivedAt": "Archived · {time}",
			"detail.viewSession": "View Session",
			"detail.noSession": "No session",
			"detail.executionStarted": "Started",
			"detail.execution.initiator": "Initiated by session {session}",
			"detail.execution.external": "Completed outside this Host by {agent}",
			"detail.executionEnded": "Ended",
			"detail.result.succeeded": "Succeeded",
			"detail.result.failed": "Failed",
			"detail.result.cancelled": "Cancelled",
			"detail.result.running": "Running",
			"delete.title": "Delete Task",
			"delete.confirm": "Delete \"{name}\"? This cannot be undone.",
			"delete.ok": "Delete",
			"delete.cancel": "Cancel",
			"status.move.backlog": "Move to Backlog",
			"status.move.todo": "Move to To Do",
			"status.move.running": "Move to Running",
			"status.move.done": "Move to Done",
			"status.move.failed": "Move to Failed",
			"exec.error.noWorkspace": "This card has no workspace pinned; choose one on the card before it can run",
			"exec.error.promptRejected": "Prompt rejected",
			"run.failed": "Run failed: {error}",
			"time.justNow": "just now",
			"detail.schedule": "Scheduled Runs",
			"detail.schedule.enable": "Enable scheduled runs",
			"detail.schedule.cron": "Cron expression",
			"detail.schedule.presets": "Presets",
			"detail.schedule.preset.daily9": "Every day 09:00",
			"detail.schedule.preset.hourly": "Every hour",
			"detail.schedule.preset.tenMin": "Every 10 minutes",
			"detail.schedule.preset.weeklyMon9": "Every Monday 09:00",
			"detail.schedule.nextRun": "Next run",
			"detail.schedule.lastTriggered": "Last triggered",
			"detail.schedule.invalid": "Invalid cron expression",
			"detail.schedule.notScheduled": "Not scheduled yet",
			"detail.schedule.dueSoon": "Due soon",
			"detail.schedule.timeZone": "Time zone",
			"detail.schedule.timeZoneHost": "Host time zone ({timeZone})",
			"detail.schedule.timeZoneHostUnknown": "Host time zone (unknown)",
			"detail.schedule.timeZoneHint": "The cron wall clock is read in this zone; daylight-saving gaps are skipped and a repeated time fires once.",
			"detail.schedule.timeZoneSearch": "Search time zones…",
			"detail.schedule.timeZoneNone": "No matching time zone",
			"detail.schedule.nextRunOverdue": "Overdue by {duration}",
			"detail.schedule.duration.days": "{count}d",
			"detail.schedule.duration.hours": "{count}h",
			"detail.schedule.duration.minutes": "{count}m",
			"detail.schedule.duration.seconds": "{count}s",
			"detail.schedule.mode": "Mode",
			"detail.schedule.mode.cron": "Recurring",
			"detail.schedule.mode.once": "Once",
			"detail.schedule.at": "Run at",
			"detail.schedule.atHint": "Planned instant, read in the selected zone; it must be in the future.",
			"detail.schedule.atInvalid": "Choose a valid future time",
			"detail.schedule.plannedAt": "Planned time",
			"detail.schedule.zoneOnceHint": "The chosen instant is read in this zone.",
			"detail.schedule.maxRuns": "Run limit",
			"detail.schedule.maxRunsUnlimited": "Unlimited",
			"detail.schedule.maxRunsValue": "At most {count} runs",
			"detail.schedule.maxRunsCustom": "Custom",
			"detail.schedule.maxRunsInvalid": "The run limit must be a positive whole number",
			"detail.schedule.runs": "Ran {done}/{total}",
			"detail.schedule.runsUnlimited": "Ran {done}",
			"detail.schedule.remaining": "{count} left",
			"detail.schedule.cancel": "Cancel schedule",
			"detail.schedule.summary.off": "Off",
			"detail.schedule.summary.on": "On · next {next}",
			"detail.schedule.summary.onFull": "On · {plan} · next {next}",
			"detail.schedule.summary.planOnce": "once at {time}",
			"detail.schedule.summary.planCron": "recurring {cron}",
			"detail.schedule.ended": "Schedule ended: {reason}",
			"detail.schedule.skipped": "Last skip: {reason}",
			"detail.schedule.stop.fired": "the one-shot ran",
			"detail.schedule.stop.limit": "the run limit was reached",
			"detail.schedule.stop.no-target": "the plan has no reachable occurrence",
			"detail.schedule.stop.missed": "the instant was missed and skipped",
			"detail.schedule.stop.busy": "the task was already running, so the occurrence was skipped",
			"detail.schedule.stop.permission": "a permission awaited human confirmation, so the occurrence was skipped",
			"detail.schedule.stop.launch-failed": "the launch failed before any execution existed, so the run was refunded",
			"card.scheduled": "scheduled",
			"card.scheduledOnce": "once",
			"new.workspace": "Workspace",
			"new.agentPreset": "Agent preset",
			"new.permission": "Permission",
			"new.model": "Model",
			"exec.workspace.recent": "Most recent (default)",
			"exec.mode.inherit": "Inherit (deployment default)",
			"exec.mode.inheritWith": "Inherit (deployment default: {preset})",
			"exec.mode.builtinGroup": "Built-in presets",
			"exec.mode.customGroup": "Custom presets",
			"preset.builtin.standard": "Standard",
			"preset.builtin.ptc": "PTC (programmatic tool calling)",
			"preset.builtin.minimal": "Minimal",
			"preset.builtin.cordis": "Cordis",
			"exec.mode.defaultSuffix": " (default)",
			"exec.mode.brokenSuffix": " (unavailable)",
			"exec.mode.removed": " (removed)",
			"exec.permission.default": "Session default",
			"exec.permission.inheritParent": "Inherit parent ({permission})",
			"exec.permission.read-only": "Read-only",
			"exec.permission.workspace-write": "Workspace Write",
			"exec.permission.danger-full-access": "Full Access",
			"exec.model.default": "Host default (agent-default-model)",
			"exec.model.unknown": " (unknown / fallback to default)",
			"exec.reasoning": "Reasoning effort",
			"exec.reasoning.inherit": "Model or Host default",
			"exec.reasoning.unknown": " (unknown effort)",
			"exec.reasoning.hint.pickModel": "Pin a model first, then choose its reasoning effort.",
			"exec.reasoning.hint.unknownModel": "The current roster cannot confirm this model's effort levels; the stored value is kept as it is.",
			"exec.reasoning.hint.noEfforts": "This model offers no selectable reasoning effort, so the model or Host default always applies.",
			"exec.reasoning.hint.inherit": "Leave it empty to follow the model or Host default.",
			"exec.reuseSession": "Continue in the same conversation",
			"exec.reuseSessionHint": "When on, later runs continue in the previous session (when that session is idle and still exists) instead of starting a new conversation each time; the pinned permission and model above are re-applied on every reuse.",
			"exec.reuseSessionHint.short": "Later runs reuse the previous idle session",
			"exec.goalRun": "Start the run with dsh's built-in /goal",
			"exec.goalRunHint": "Off by default: when checked, the run arms dsh built-in /goal with the task objective, so the session keeps working automatic continuation rounds until the agent marks the goal complete, and the board settles the execution only when that goal really ends. Unchecked: one plain turn.",
			"exec.goalRunHint.short": "Automatic rounds; the execution settles when the goal ends",
			"exec.goalRunGlobalOff": "The global switch is off, so checking it has no effect yet",
			"exec.skipVerification": "Skip acceptance for this task",
			"exec.skipVerificationHint": "Off by default: when checked, a goal-form run of this task no longer gates update_goal on a passing acceptance, and the execution record is marked as skipped. It applies only to executions started afterwards, and means nothing while the board-wide acceptance switch is off.",
			"exec.skipVerificationHint.short": "This card runs without an acceptance verdict",
			"detail.executionSettings": "Execution Settings",
			"detail.settings.advanced": "Advanced settings",
			"detail.settings.summary.none": "All off",
			"detail.settings.summary.reuseSession": "Same conversation",
			"detail.settings.summary.goal": "/goal run",
			"detail.settings.summary.skipVerification": "Acceptance skipped",
			"exec.hint": "Applied when the task runs: the workspace decides where the execution session lands; the agent preset composes the session (tool face and prompt sections); the permission is applied through the /permission command. Blank inherits the deployment default.",
			"exec.hint.short": "Blank inherits the deployment default; applied at run time",
			"settings.title": "Task Board",
			"settings.description": "Task orchestration, agent announcement and goal acceptance.",
			"settings.enabled": "Master switch",
			"settings.enabledCardHint": "Announcement, sleep protection and subtask depth.",
			"settings.enabledHint": "When off, the sidebar entry and board view are hidden and the task_board_* agent tools are unregistered; while on, any session can read and drive the board, its subtasks and its schedules through those tools.",
			"settings.enabledHintBrief": "Off hides the entry and board view and unregisters the task_board_* tools.",
			"settings.announceToAgent": "Announce to agents",
			"settings.announceToAgentHint": "On: every agent system prompt includes a note about this board. Off: no announcement; agents learn about the board only when you mention it.",
			"settings.announceToAgentHintBrief": "Every system prompt carries a note about this board.",
			"settings.preventIdleSleep": "Prevent idle system sleep",
			"settings.preventIdleSleepHint": "Off by default. When enabled, the Host prevents idle system sleep while any DSH session runs, any schedule is enabled, or session state is not yet known. The display may still turn off.",
			"settings.preventIdleSleepHintBrief": "Blocks idle system sleep while a session runs or a schedule is enabled.",
			"settings.trustForwardedProxy": "Trust forwarded requests",
			"settings.trustForwardedProxyHint": "Off by default. While it is off the fence behaves exactly as if the setting did not exist: a request carrying CF-Connecting-IP or X-Forwarded-For is never treated as local. Turn it on only when the reverse proxy or tunnel is one you (the operator) run yourself and it dials this machine loopback upstream (127.0.0.1:<port>): even then such a request must still carry a browser same-origin marker, and an explicit cross-site request stays refused. Do not enable it for a reverse proxy hosted by a third party, which can forge those markers on your behalf.",
			"settings.trustForwardedProxyHintBrief": "On only for a proxy of your own that dials this machine loopback.",
			"settings.powerBoundary": "Closing the lid, hibernate, shutdown or a low battery is outside the guarantee.",
			"settings.powerError": "Latest power-protection error: {error}",
			"settings.powerPhase": "Protection",
			"settings.powerPlatform": "Platform",
			"settings.powerRunning": "Running sessions",
			"settings.powerSchedules": "Enabled schedules",
			"settings.powerUnknown": "unknown",
			"settings.inherit": "Inherit",
			"settings.on": "On",
			"settings.off": "Off",
			"settings.overridden": "Changed",
			"settings.reset": "Reset to default",
			"settings.notExposed": "This DSH version does not open the task board settings.",
			"settings.readOnly": "Settings are read-only.",
			"settings.expand": "Show settings",
			"settings.collapse": "Hide settings",
			"settings.saveFailed": "Not saved.",
			"settings.invalidNumber": "Enter a number, or leave it empty for the default.",
			"settings.sessionPollSeconds": "Session poll interval (seconds)",
			"settings.sessionPollSecondsHint": "Default 5. The Host reads the DSH session roster only while the board has something to reconcile: a running card or an open execution. With neither it stops polling and never re-scans the persisted session directory. Range 1 to 300 seconds: a shorter interval settles runs sooner and costs the Host more.",
			"settings.sessionPollSecondsHintBrief": "How often sessions are checked; shorter settles sooner.",
			"settings.maxSubtaskDepth": "Subtask depth limit",
			"settings.maxSubtaskDepthHint": "Default 1: a task may carry one level of subtasks, and a subtask cannot create or link further subtasks. Maximum 3. The limit only decides how deep the tree under one card can go: a run still opens that card's own single session and dispatches its subtasks itself, so the depth never changes how many sessions a run opens.",
			"settings.maxSubtaskDepthHintBrief": "How deep subtasks may go.",
			"settings.maxSubtaskDepthOption": "{depth} levels",
			"settings.runLaunchWidth": "Concurrent run launches",
			"settings.runLaunchWidthHint": "Default 3. When several cards want to run at the same time, a manual run, a re-run and a due schedule alike, only this many runs are admitted at once: each creates its session and queues its prompt, and the rest wait their turn. Running one card always opens just that card's own session, so this value never changes the shape of a single-card run. The default comes from this repository's measured guidance for heavy implementation subagents (at most three). Range 1 to 16: a larger width starts runs sooner and costs the Host more memory and swap. Edited during a run, it bounds the launches that have not been admitted yet.",
			"settings.runLaunchWidthHintBrief": "How many runs start at once; the rest wait.",
			"settings.spendBudgetTokens": "Daily token cap",
			"settings.spendBudgetTokensHint": "Default 0 means no gate: behavior is exactly what it was before this setting existed, with no ledger read and no counting. With a positive cap, once today's measured spend reaches it a manual run or re-run is refused and the caller sees that message as the refusal, while a due schedule writes the reason to the scheduler error and skips that occurrence without spending a planned run — raising the cap, or the local day rolling over, lets the next trigger run as usual. The unit is tokens rather than money: the usage ledger prices only DeepSeek's own routes and stays 0 on every other route. Today's spend is that ledger's local-date bucket summed over input, cache read/write and output, the same measure the usage panel shows.",
			"settings.spendBudgetTokensHintBrief": "Past today's cap, manual runs are refused and due schedules skip.",
			"settings.runBehaviorTitle": "Run behavior",
			"settings.runBehaviorCardHint": "The global native /goal switch (master control, off by default).",
			"settings.goalRunGlobal": "Native /goal",
			"settings.goalRunGlobalHint": "Off by default. While off, every task runs one plain turn and never calls dsh built-in /goal; a run uses native /goal only when this is on AND the task-level option is checked (see the task option below). The task-level checkbox always stays operable and this switch never rewrites it: the master switch only decides whether that choice takes effect. The switch is frozen when an execution starts, so it only affects runs opened afterwards.",
			"settings.goalRunGlobalHintBrief": "A run uses native /goal only while this is on.",
			"settings.goalRunGlobalDisabledTaskOption": "The global native /goal switch is off: the task-level option can still be checked or cleared, but it has no effect right now and the preference you save is never rewritten; turning the global switch back on applies it. This execution runs one plain turn and performs no goal acceptance.",
			"settings.goalVerificationTitle": "Task acceptance",
			"settings.goalVerification": "Task acceptance",
			"settings.goalVerificationCardHint": "The switch, the judge model and the criteria threshold.",
			"settings.goalVerificationHint": "On by default: a task executed in goal form must pass one acceptance before update_goal may mark it complete (the three coding criteria, aimed at engineering tasks, a 0.65 threshold, two rounds per criterion with the A/B slots swapped, and the work must beat the empty-work baseline). A first failure returns the total, the per-criterion scores and the located findings to the fixing agent, and one execution may accept at most twice; a second failure fails that execution. It affects only this board goal-form executions, never plain chat and never a task pinned to goalRun: false. Every acceptance really calls the judge model and spends quota.",
			"settings.goalVerificationHintBrief": "Two rounds per criterion, and each acceptance calls the judge model.",
			"settings.goalVerificationModel": "Judge model",
			"settings.goalVerificationModelHint": "Blank inherits the host: the default route of the host model catalog, never the card pinned execution model.",
			"settings.goalVerificationModelHintBrief": "Blank inherits the host default route, never the model pinned on the card.",
			"settings.goalVerificationModelInherit": "Inherit host ({model})",
			"settings.goalVerificationModelInheritUnknown": "Inherit host (no model catalog)",
			"settings.goalVerificationEffort": "Reasoning effort",
			"settings.goalVerificationEffortHint": "Blank inherits the host default level. A level the target model does not declare is never sent blindly: the acceptance falls back to that model own default level, and the fallback is reported below.",
			"settings.goalVerificationEffortHintBrief": "Blank inherits the host default level. A level the model lacks falls back automatically.",
			"settings.goalVerificationEffortInherit": "Inherit host ({effort})",
			"settings.goalVerificationEffortInheritUnknown": "Inherit host (model default level)",
			"settings.goalVerificationResolved": "Resolved acceptance configuration",
			"settings.goalVerificationResolvedModel": "Judge model: {model}",
			"settings.goalVerificationResolvedEffort": "Reasoning effort: {effort}",
			"settings.goalVerificationResolvedNoEffort": "Reasoning effort: not sent explicitly (the model default)",
			"settings.goalVerificationResolvedSource": "Source: {source}",
			"settings.goalVerificationSourceInherit": "inherited from the host",
			"settings.goalVerificationSourceExplicit": "explicit configuration",
			"settings.goalVerificationResolvedPreset": "Rubric: coding (Specification Adherence / Output Match / Error Signal Detection), threshold {threshold}",
			"settings.goalVerificationRouteMissing": "The host serves no model catalog, so no judge route resolves: with acceptance on, a goal completion claim is refused and recorded as an acceptance anomaly.",
			"settings.goalVerificationEffortFallback": "The selected reasoning effort {requested} is not supported by the target model; it falls back to {resolved}.",
			"settings.goalVerificationEffortFallbackNone": "The selected reasoning effort {requested} is not supported by the target model; it falls back to that model default level (not sent explicitly).",
			"settings.cardDefaultsTitle": "New-card defaults",
			"settings.cardDefaultsCardHint": "What the new-task dialog opens with: agent preset, permission, model and reasoning effort. Blank sets nothing, so creating a card behaves exactly as it does unconfigured. They are only prefills and change no existing meaning, and every new card stays editable; the default reasoning effort applies only while a card ends up on the configured default model.",
			"settings.cardDefaultsCardBrief": "What a new card opens with: preset, permission, model and effort.",
			"settings.cardDefaultModeHint": "Blank pins nothing: a new card keeps following the deployment default preset. A target resolves as the explicit choice in the new-task dialog, then the value carried over from the source card or parent, then this default; a subtask keeps what its parent already pinned.",
			"settings.cardDefaultModeHintBrief": "Blank prefills nothing, so a new card keeps the deployment default preset.",
			"settings.cardDefaultPermissionHint": "Blank sets nothing (the session default applies). A default above the session permission baseline is still only a prefill: the card still needs a human confirmation before it may run. A subtask never carries its parent permission; this default fills in only where the parent pinned none.",
			"settings.cardDefaultPermissionHintBrief": "Blank sets nothing. A default above the session baseline still needs a human confirmation.",
			"settings.cardDefaultModelHint": "Blank is the host default (agent-default-model). An explicit choice in the dialog wins over the value carried over from the source card or parent, which wins over this default; a caller that pins a model of its own borrows no default reasoning level.",
			"settings.cardDefaultModelHintBrief": "Blank is the host default model, and an explicit dialog choice always wins over it.",
			"settings.goalVerificationModelInvalid": "The configured judge model is not a provider/model route; the host default is used instead.",
			"running.executing": "Executing",
			"running.verifying": "Verifying",
			"running.repairing": "Fixing a failed acceptance",
			"running.verificationPassed": "Acceptance passed",
			"running.verificationFailed": "Acceptance failed",
			"running.verificationInvalid": "Invalid acceptance, waiting for a human",
			"verify.title": "Acceptance report",
			"verify.status.passed": "Passed",
			"verify.status.failed": "Failed",
			"verify.status.exception": "Anomaly",
			"verify.status.verifying": "Verifying",
			"verify.status.pending": "Not yet verified",
			"verify.status.off": "Acceptance was off for this execution",
			"verify.status.invalid": "Invalid acceptance",
			"verify.status.invalidHeld": "Invalid acceptance, waiting for a human",
			"verify.attemptInvalid": "Invalid acceptance {index}",
			"verify.invalidReason.missing-finding": "A failing criterion carries no structured finding of its own",
			"verify.invalidReason.unlocatable-quote": "A finding cites a passage that is not in the evidence the judge saw",
			"verify.invalidReason.baseline-finding": "A finding points at the empty-work baseline instead of this execution's work",
			"verify.invalidReason.vacuous-finding": "A finding is empty or a generic evaluation with no observation or difference",
			"verify.invalidReason.insufficient-evidence": "The judge saw too little evidence (for example a truncated trace) to support a veto",
			"verify.invalidReason.unknown": "No usable quality verdict was produced",
			"verify.invalidCounts": "Valid quality verdicts {quality}/{max} · invalid acceptances {invalid}/{maxInvalid} · anomalies {exceptions}/{max}",
			"verify.invalidDetail": "Invalid because: {reason}",
			"verify.criterionFindings": "Structured findings (criterion · cited location · verbatim citation)",
			"verify.criterionFinding": "{criterion} · {location}: \"{quote}\"",
			"verify.criterionFindingFull": "{criterion} · {location}: \"{quote}\" requirement: {requirement} observed: {observation} gap: {gap}",
			"verify.location.task": "task statement",
			"verify.location.trajectory": "execution trajectory",
			"verify.location.workspace": "host-recorded changes",
			"verify.location.baseline": "empty-work baseline (not evidence against the work)",
			"verify.location.unknown": "location not named",
			"verify.detailRemoved": "This attempt detail was cleaned up automatically after the execution passed and settled (the judge did report evidence).",
			"verify.cleanup.cleaned": "The acceptance-only detail of this execution was cleaned up automatically after it passed and settled; what remains is the lightweight audit credential.",
			"verify.cleanup.pending": "The acceptance-only detail is pending cleanup (started once the execution passes and settles).",
			"verify.cleanup.failed": "Cleaning the acceptance detail failed after {attempts} attempts: {error}. The pass record is still valid and the host retries on its next start.",
			"verify.cleanup.audit": "Kept credential: attempt {index} · {stage} · score {score} · evidence hash {hash}",
			"verify.cleanup.stage.quality": "quality verdict",
			"verify.cleanup.stage.invalid": "invalid acceptance",
			"verify.cleanup.stage.exception": "acceptance anomaly",
			"verify.cleanup.stage.budget": "time budget exhausted",
			"verify.summary": "Total {score} (threshold {threshold}) · empty-work baseline {baseline}",
			"verify.criteria": "Per-criterion scores",
			"verify.criterion": "{name}: {score} (threshold {threshold})",
			"verify.rounds": "{rounds} rounds per criterion, A/B slots swapped, averaged",
			"verify.judge": "Judge {model} (reasoning effort {effort})",
			"verify.judgeNoEffort": "Judge {model} (reasoning effort: not sent explicitly)",
			"verify.judgeInherited": "Judge {model} (inherited from the host)",
			"verify.attempt": "Acceptance {index}",
			"verify.attemptException": "Acceptance anomaly {index}",
			"verify.counts": "Quality verdicts {quality}/{max} · anomalies {exceptions}/{max}",
			"verify.findings": "Findings",
			"verify.noFindings": "The judge reported no locatable finding",
			"verify.evidence": "Evidence: {chars} characters · {entries} trace entries · {omitted} characters truncated",
			"verify.workspaceEvidence": "{files} changed file(s) observed by the host",
			"verify.usage": "Usage: {calls} requests · {input} input · {output} output · {reasoning} reasoning tokens",
			"verify.usageIncomplete": " (at least one request usage is unknown; these counts are a floor)",
			"verify.finalFailure": "Verdict basis: {reason}",
			"verify.applicability.disabled": "Acceptance was off when this execution started; it settles on the historical verdict.",
			"verify.applicability.goalUnavailable": "This execution never became a goal run (the card did not check Start with /goal, or /goal was refused or unavailable), so acceptance was not enforced.",
			"verify.applicability.skipped": "This card checked Skip acceptance, so the execution was never judged.",
			"verify.applicability.teamMember": "Team member: the Lead team-summary evidence is accepted as one execution.",
			"verify.applicability.goalDisabled": "The global native /goal switch was off when this execution started, so it ran one plain turn: no goal acceptance was performed, which neither counts as a pass nor fails the run.",
			"verify.effortFallback": "Reasoning effort fallback: {requested} → {resolved}",
			"verify.thresholdValue": "{value}%",
			"detail.parent": "Parent task",
			"detail.parent.open": "Open parent task",
			"detail.subtasks": "Subtasks",
			"detail.subtasks.empty": "No subtasks yet",
			"detail.subtasks.add": "Add subtask",
			"detail.subtasks.link": "Link existing task",
			"detail.subtasks.detach": "Detach",
			"detail.subtasks.runningLock": "This subtask is running; it can be detached or re-linked once it settles",
			"detail.subtasks.runHint": "Running this card opens one session, this card's own: it reads the {count} unfinished subtasks below, dispatches them in dependency order, and writes each subtask conclusion back once they finish. While any subtask is still unfinished, the run uses the liangshen preset; if that preset is missing, the run is refused outright.",
			"detail.subtasks.runHintSettled": "Every subtask already sits in the done column, so this run opens only this card's own session and leaves them alone. To run one again, move it back to the todo column or run it on its own.",
			"detail.subtasks.waiting": "Waiting for subtasks",
			"detail.subtasks.depthLimit": "The subtask depth limit is {depth}; a subtask cannot create or link further subtasks.",
			"detail.subtasks.hostOnly": "Connect to the Host to create or link subtasks.",
			"new.subtaskTitle": "New Subtask",
			"new.subtaskInherit": "Execution settings left unset inherit the parent (workspace, mode, permission, model); override any of them here.",
			"link.subtask.title": "Link an existing task",
			"link.subtask.hint": "Only an on-board task without a parent can be linked; it then becomes a subtask of this task.",
			"link.subtask.empty": "No task can be linked",
			"link.subtask.confirm": "Link",
			"card.subtask": "subtask",
			"card.subtasks": "{count} subtasks",
			"card.subtasksFailed": "{count} failed",
			"card.subtasksRunning": "{count} running",
			"card.subtasksBreakdown": "Subtasks {total}: {done} done, {running} running, {failed} failed",
			"card.result.succeeded": "last succeeded",
			"card.result.failed": "last failed",
			"card.result.cancelled": "last cancelled",
			"card.declared": "set by hand",
			"card.declaredHint": "The column disagrees with the latest run: it was set by a manual move or an external system (such as a closed issue), not by that run settling.",
			"card.openSession": "Open the latest execution session",
			"card.tagsLabel": "labels {tags}",
			"card.time.created": "Created {time}",
			"card.time.started": "Running {time}",
			"card.time.settled": "Settled {time}",
			"card.time.archived": "Archived {time}",
			"card.time.updated": "Updated {time}",
			"board.density.compact": "Switch to compact cards",
			"board.density.comfortable": "Switch to full cards",
			"board.source.local": "Local tasks",
			"board.group.today": "Today",
			"board.group.week": "Last 7 days",
			"board.group.earlier": "Earlier",
			"board.group.expand": "Show {count}",
			"board.group.collapse": "Collapse",
			"board.hideSubtasks": "Hide subtasks",
			"board.showSubtasks": "Show subtasks",
			"board.subtaskFilterHint": "The board shows parent tasks only; a text or label filter reveals the subtasks automatically.",
			"settings.enabledTopic": "Basics"
		};
		/** Active dictionary, picked by the document language at call time. */
		function dictionary() {
			return (typeof document < "u" ? document.documentElement.lang : "zh").toLowerCase().startsWith("en") ? en : zh;
		}
		/**
		* SDK translate seat wired by the browser apply() once ctx.locale is bound
		* (setRuntimeTranslate). When present it reads the ACTIVE locale at call
		* time, so plain-DOM surfaces (sidebar row, toggles) follow a runtime
		* language switch; the document-language pick above stays only as the
		* unwired fallback (locale service absent, module-scope early callers).
		*/
		let runtimeT;
		/** Wire the SDK translate seat; pass undefined to restore the document-language pick. */
		function setRuntimeTranslate(t) {
			runtimeT = t;
		}
		/** Translate a key with optional {name} template params. */
		function t(key, params) {
			if (runtimeT !== void 0) return runtimeT(key, params);
			let text = dictionary()[key];
			if (params !== void 0) for (let [name, value] of Object.entries(params)) text = text.replaceAll(`{${name}}`, value);
			return text;
		}
		// src/client/board.module.css
		let tagId$3 = "task-board:src/client/board.module.css";
		if (typeof document < "u" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$3) + "]") === null) {
			let tag = document.createElement("style");
			tag.setAttribute("data-plugin-css", tagId$3), tag.textContent = "[data-dsh-taskboard-view]{box-sizing:border-box;background:var(--dsw-alias-bg-base);flex-direction:column;width:100%;min-width:0;height:100%;min-height:0;display:flex;container:Sr3ygG_task-board-view/inline-size}.Sr3ygG_board{--dsh-tb-control-h:30px;--dsh-tb-control-radius:8px;--dsh-tb-control-gap:8px;--dsh-tb-icon-size:30px;--dsh-tb-hit-size:44px;--dsh-tb-motion-enter:.16s;--dsh-tb-motion-close:.14s;--dsh-tb-ease:cubic-bezier(.2, 0, 0, 1);--dsh-tb-rail:12px;--dsh-tb-card-stripe:3px;--dsh-tb-card-inset:8px;--dsh-tb-card-row:18px;--dsh-tb-card-gap:6px;box-sizing:border-box;background:var(--dsw-alias-bg-base);min-width:0;height:100%;min-height:0;color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family);flex-direction:column;gap:12px;padding:14px 16px 16px;display:flex}.Sr3ygG_boardHeader{flex:none;align-items:center;gap:10px;display:flex}.Sr3ygG_boardTools{align-items:center;gap:var(--dsh-tb-control-gap);flex:auto;justify-content:flex-end;min-width:0;margin-left:auto;display:flex}.Sr3ygG_boardTitle{color:var(--dsw-alias-label-primary);white-space:nowrap;margin:0;font-size:15px;font-weight:700}.Sr3ygG_backButton{align-items:center;gap:4px;display:inline-flex}.Sr3ygG_toolGlyph{flex:none;justify-content:center;align-items:center;display:none}.Sr3ygG_toolGlyph svg{width:16px;height:16px}.Sr3ygG_toolLabel{white-space:nowrap;display:inline}.Sr3ygG_search{box-sizing:border-box;min-width:120px;height:var(--dsh-tb-control-h);color:var(--dsw-alias-label-primary);background:var(--dsw-specific-input-major);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsh-tb-control-radius);outline:none;flex:0 260px;padding:0 10px;font-size:13px}.Sr3ygG_search::placeholder{color:var(--dsw-alias-label-tertiary)}.Sr3ygG_columns{overscroll-behavior-inline:contain;scrollbar-color:var(--dsw-alias-border-l3) var(--dsw-alias-interactive-bg-hover);scrollbar-width:thin;flex:1;grid-auto-columns:minmax(220px,1fr);grid-auto-flow:column;gap:12px;min-height:0;padding-bottom:6px;display:grid;overflow:auto hidden}.Sr3ygG_columns::-webkit-scrollbar{height:10px}.Sr3ygG_columns::-webkit-scrollbar-track{background:var(--dsw-alias-interactive-bg-hover);border-radius:999px}.Sr3ygG_columns::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l3);background-clip:content-box;border:2px solid #0000;border-radius:999px}.Sr3ygG_columns::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-border-l4);background-clip:content-box}.Sr3ygG_column{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;flex-direction:column;min-height:0;display:flex;overflow:hidden}.Sr3ygG_columnHeader{padding:8px var(--dsh-tb-rail);min-height:calc(var(--dsh-tb-card-row) + 18px);flex:none;align-items:center;gap:8px;display:flex}.Sr3ygG_columnTitle{color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap;flex:1;margin:0;font-size:13px;font-weight:700;overflow:hidden}.Sr3ygG_columnCount{min-width:0;font-size:12px;line-height:var(--dsh-tb-card-row);color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-interactive-bg-hover);border-radius:999px;flex:none;padding:0 8px}.Sr3ygG_statusDot{border-radius:50%;flex:none;width:8px;height:8px}.Sr3ygG_statusDot[data-status=backlog]{background:var(--dsw-alias-label-tertiary)}.Sr3ygG_statusDot[data-status=todo]{background:var(--dsw-alias-state-business-primary)}.Sr3ygG_statusDot[data-status=running]{background:var(--dsw-alias-state-warn-primary)}.Sr3ygG_statusDot[data-status=done]{background:var(--dsw-alias-state-success-primary)}.Sr3ygG_statusDot[data-status=failed]{background:var(--dsw-alias-state-error-primary)}.Sr3ygG_cards{padding:2px var(--dsh-tb-rail) 10px;flex-direction:column;flex:1;gap:6px;min-height:0;display:flex;overflow-y:auto}.Sr3ygG_columnEmpty{text-align:center;color:var(--dsw-alias-label-tertiary);padding:24px 0;font-size:12px}.Sr3ygG_card{grid-template-columns:var(--dsh-tb-card-stripe) minmax(0, 1fr);column-gap:var(--dsh-tb-card-inset);row-gap:var(--dsh-tb-card-gap);padding:8px calc(var(--dsh-tb-card-stripe) + var(--dsh-tb-card-inset)) 8px 0;text-align:left;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);cursor:pointer;color:var(--dsw-alias-label-primary);border-radius:10px;flex:none;align-content:start;font-family:inherit;transition:box-shadow .12s,border-color .12s,transform .12s;display:grid;position:relative;overflow:hidden}.Sr3ygG_card>:not(.Sr3ygG_cardOpen){z-index:1;grid-column:2;min-width:0;position:relative}.Sr3ygG_card:before{content:\"\";width:var(--dsh-tb-card-stripe);pointer-events:none;background:0 0;position:absolute;top:0;bottom:0;left:0}.Sr3ygG_card[data-tone=running]:before{background:var(--dsw-alias-state-warn-primary)}.Sr3ygG_card[data-tone=succeeded]:before{background:var(--dsw-alias-state-success-primary)}.Sr3ygG_card[data-tone=failed]:before{background:var(--dsw-alias-state-error-primary)}.Sr3ygG_card[data-tone=cancelled]:before{background:var(--dsw-alias-label-tertiary)}.Sr3ygG_card:hover{box-shadow:var(--dsw-shadow-lv2);border-color:var(--dsw-alias-border-l3);transform:translateY(-1px)}.Sr3ygG_card[data-compact]:hover{box-shadow:none;transform:none}.Sr3ygG_card[data-status=running]{border-color:var(--dsw-alias-state-warn-primary)}.Sr3ygG_cardOpen{z-index:0;border-radius:inherit;cursor:pointer;background:0 0;border:0;margin:0;padding:0;position:absolute;inset:0}.Sr3ygG_cardOpen:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}.Sr3ygG_cardTitleRow{align-items:flex-start;gap:6px;min-width:0;display:flex}.Sr3ygG_cardKind{font-size:12px;font-weight:600;line-height:var(--dsh-tb-card-row);white-space:nowrap;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover);border-radius:999px;flex:none;padding:0 8px}.Sr3ygG_cardTitle{-webkit-line-clamp:2;-webkit-box-orient:vertical;min-width:0;font-size:13px;font-weight:600;line-height:1.4;display:-webkit-box;overflow:hidden}.Sr3ygG_card[data-compact]{row-gap:2px;padding-top:6px;padding-bottom:6px}.Sr3ygG_card[data-compact] .Sr3ygG_cardTitle{-webkit-line-clamp:1;font-size:12px;font-weight:500}.Sr3ygG_cardDecoration{flex:none;align-items:center;gap:4px;display:inline-flex}.Sr3ygG_cardDecoration:empty{display:none}.Sr3ygG_cardExcerpt{color:var(--dsw-alias-label-secondary);-webkit-line-clamp:2;-webkit-box-orient:vertical;font-size:12px;line-height:1.4;display:-webkit-box;overflow:hidden}.Sr3ygG_cardMeta{min-height:var(--dsh-tb-card-row);font-size:12px;line-height:var(--dsh-tb-card-row);color:var(--dsw-alias-label-tertiary);flex-wrap:wrap;align-items:center;gap:4px 8px;display:flex}.Sr3ygG_cardTime{text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums;flex:auto;min-width:max-content;overflow:hidden}.Sr3ygG_cardSchedule{min-width:0;height:var(--dsh-tb-card-row);white-space:nowrap;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover);border-radius:999px;flex:none;align-items:center;gap:4px;padding:0 8px;font-size:12px;line-height:1;display:inline-flex}.Sr3ygG_cardRun{height:var(--dsh-tb-card-row);font-size:12px;line-height:var(--dsh-tb-card-row);color:var(--dsw-alias-label-tertiary);flex:none;align-items:center;gap:6px;display:inline-flex}.Sr3ygG_cardRun[data-declared]{text-underline-offset:2px;text-decoration:underline dotted}.Sr3ygG_cardResult{font-size:12px;font-weight:600;line-height:var(--dsh-tb-card-row);color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-state-warn-secondary);border-radius:999px;flex:none;padding:0 8px}.Sr3ygG_cardResult[data-result=succeeded]{color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-state-success-secondary)}.Sr3ygG_cardResult[data-result=failed]{color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-state-error-secondary)}.Sr3ygG_cardResult[data-result=cancelled]{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover)}.Sr3ygG_cardSession{width:var(--dsh-tb-card-row);height:var(--dsh-tb-card-row);color:var(--dsw-alias-state-business-primary);flex:none;justify-content:center;align-items:center;display:inline-flex}.Sr3ygG_cardAction{cursor:pointer;background:0 0;border:0;border-radius:6px;padding:0;font-family:inherit;position:relative}.Sr3ygG_cardAction:after{content:\"\";width:var(--dsh-tb-hit-size);height:var(--dsh-tb-hit-size);position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)}.Sr3ygG_cardAction:hover{background:var(--dsw-alias-interactive-bg-hover)}.Sr3ygG_cardAction:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}.Sr3ygG_cardGroup{flex-direction:column;gap:6px;display:flex}.Sr3ygG_cardGroupHeader{min-height:var(--dsh-tb-card-row);color:var(--dsw-alias-label-tertiary);align-items:center;gap:6px;padding:4px 0 0;font-size:12px;font-weight:600;display:flex}.Sr3ygG_cardGroupCount{font-weight:400}.Sr3ygG_cardGroupHeader .Sr3ygG_linkButton{margin-left:auto;font-size:12px}.Sr3ygG_sourceGroup{gap:6px}.Sr3ygG_sourceGroupHeader{color:var(--dsw-alias-label-secondary)}.Sr3ygG_sourceGroupLabel{overflow-wrap:anywhere;flex:auto;min-width:0}.Sr3ygG_densityToggle{width:var(--dsh-tb-card-row);height:var(--dsh-tb-card-row);color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:0;border-radius:6px;flex:none;justify-content:center;align-items:center;padding:0;display:inline-flex;position:relative}.Sr3ygG_densityToggle:after{content:\"\";width:var(--dsh-tb-hit-size);height:var(--dsh-tb-hit-size);position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)}.Sr3ygG_densityToggle:hover,.Sr3ygG_densityToggle[data-active=true]{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}.Sr3ygG_densityToggle:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}.Sr3ygG_cardStatus{min-height:var(--dsh-tb-card-row);font-size:12px;line-height:var(--dsh-tb-card-row);color:var(--dsw-alias-label-tertiary);align-items:center;gap:8px;display:flex}.Sr3ygG_cardStatusText{flex:0 auto;align-items:center;gap:8px;min-width:0;display:flex}.Sr3ygG_cardStatusTrail{flex:none;align-items:center;gap:8px;display:flex}.Sr3ygG_cardRuns{font-variant-numeric:tabular-nums;white-space:nowrap}.Sr3ygG_cardRunningLabel{text-overflow:ellipsis;white-space:nowrap;min-width:0;color:var(--dsw-alias-state-warn-primary);flex:0 auto;font-size:12px;overflow:hidden}.Sr3ygG_cardSpinnerSlot{width:var(--dsh-tb-card-row);height:var(--dsh-tb-card-row);flex:none;justify-content:center;align-items:center;display:inline-flex}.Sr3ygG_cardSpinner{border:2px solid var(--dsw-alias-state-warn-primary);border-top-color:#0000;border-radius:50%;flex:none;width:12px;height:12px;animation:.8s linear infinite Sr3ygG_dshTbSpin}@keyframes Sr3ygG_dshTbSpin{to{transform:rotate(360deg)}}.Sr3ygG_primaryButton,.Sr3ygG_ghostButton,.Sr3ygG_dangerButton,.Sr3ygG_iconButton{box-sizing:border-box;height:var(--dsh-tb-control-h);border-radius:var(--dsh-tb-control-radius);cursor:pointer;white-space:nowrap;justify-content:center;align-items:center;gap:6px;font-family:inherit;display:inline-flex}.Sr3ygG_primaryButton,.Sr3ygG_dangerButton{padding:0 14px;font-size:13px;font-weight:600}.Sr3ygG_primaryButton{color:var(--dsw-alias-label-primary-foreground);background:var(--dsw-alias-button-primary-fill);border:1px solid #0000}.Sr3ygG_dangerButton{color:var(--dsw-alias-label-primary-foreground);background:var(--dsw-alias-state-error-primary);border:1px solid #0000}.Sr3ygG_ghostButton{color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);background:0 0;padding:0 12px;font-size:13px}.Sr3ygG_ghostButton[data-active=true]{color:var(--dsw-alias-label-primary-foreground);background:var(--dsw-alias-button-primary-fill);border-color:#0000}.Sr3ygG_primaryButton:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}.Sr3ygG_ghostButton:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}.Sr3ygG_ghostButton[data-active=true]:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}.Sr3ygG_dangerButton:hover:not(:disabled){filter:brightness(1.08)}.Sr3ygG_dangerButton:active:not(:disabled){filter:brightness(.94)}.Sr3ygG_primaryButton:disabled,.Sr3ygG_dangerButton:disabled{opacity:.5;cursor:default}.Sr3ygG_ghostButton:disabled{opacity:.45;cursor:default}.Sr3ygG_iconButton{width:var(--dsh-tb-icon-size);color:var(--dsw-alias-label-secondary);background:0 0;border:1px solid #0000;padding:0;position:relative}.Sr3ygG_iconButton:after{content:\"\";width:var(--dsh-tb-hit-size);height:var(--dsh-tb-hit-size);position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)}.Sr3ygG_iconButton:disabled{opacity:.45;cursor:default}.Sr3ygG_linkButton{color:var(--dsw-alias-state-business-primary);cursor:pointer;white-space:nowrap;background:0 0;border:none;padding:0;font-size:12px}.Sr3ygG_linkButton:hover{text-decoration:underline}.Sr3ygG_modalBackdrop{z-index:1300;background:var(--dsw-alias-bg-mask-1);animation:Sr3ygG_dshTbBackdropIn var(--dsh-tb-motion-enter) var(--dsh-tb-ease) both;justify-content:center;align-items:center;display:flex;position:fixed;inset:0}.Sr3ygG_modalBackdrop[data-state=closing]{animation:Sr3ygG_dshTbBackdropOut var(--dsh-tb-motion-close) var(--dsh-tb-ease) both}.Sr3ygG_modal,.Sr3ygG_detail{animation:Sr3ygG_dshTbSurfaceIn var(--dsh-tb-motion-enter) var(--dsh-tb-ease) both}.Sr3ygG_modalBackdrop[data-state=closing] .Sr3ygG_modal,.Sr3ygG_modalBackdrop[data-state=closing] .Sr3ygG_detail{animation:Sr3ygG_dshTbSurfaceOut var(--dsh-tb-motion-close) var(--dsh-tb-ease) both}@keyframes Sr3ygG_dshTbBackdropIn{0%{opacity:0}to{opacity:1}}@keyframes Sr3ygG_dshTbBackdropOut{0%{opacity:1}to{opacity:0}}@keyframes Sr3ygG_dshTbSurfaceIn{0%{opacity:0;transform:translateY(8px)scale(.98)}to{opacity:1;transform:none}}@keyframes Sr3ygG_dshTbSurfaceOut{0%{opacity:1;transform:none}to{opacity:0;transform:translateY(8px)scale(.98)}}.Sr3ygG_modal{background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);width:min(520px,100vw - 48px);max-height:calc(100vh - 96px);box-shadow:var(--dsw-shadow-lv3);color:var(--dsw-alias-label-primary);border-radius:14px;flex-direction:column;gap:10px;padding:18px;display:flex;overflow:hidden}.Sr3ygG_modalTitle{margin:0;font-size:16px;font-weight:700}.Sr3ygG_confirmMessage{color:var(--dsw-alias-label-secondary);white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font-size:13px;line-height:1.5}.Sr3ygG_modalFooter{justify-content:flex-end;gap:10px;margin-top:4px;display:flex}.Sr3ygG_modalHeader{align-items:center;gap:10px;display:flex}.Sr3ygG_modalHeader>.Sr3ygG_modalTitle{text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;overflow:hidden}.Sr3ygG_tagManageList{flex-direction:column;gap:6px;margin:0;padding:0;list-style:none;display:flex}.Sr3ygG_tagManageRow{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsh-tb-control-radius);flex-wrap:wrap;align-items:center;gap:8px;padding:6px 8px;display:flex}.Sr3ygG_tagManageName{text-overflow:ellipsis;white-space:nowrap;min-width:0;color:var(--dsw-alias-label-primary);flex:auto;font-size:13px;overflow:hidden}.Sr3ygG_tagManageCount{color:var(--dsw-alias-label-tertiary);flex:none;font-size:12px}.Sr3ygG_tagManageInput{flex:auto;min-width:0}.Sr3ygG_tagManageMerge{color:var(--dsw-alias-label-tertiary);flex:1 0 100%;font-size:12px}.Sr3ygG_tagCleanup{align-items:center;gap:var(--dsh-tb-control-gap);flex:none;display:flex}.Sr3ygG_tagCleanup .Sr3ygG_ghostButton{flex:none}.Sr3ygG_helpButton{box-sizing:border-box;width:var(--dsh-tb-control-h);height:var(--dsh-tb-control-h);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);cursor:help;background:0 0;border-radius:50%;flex:none;justify-content:center;align-items:center;padding:0;font-family:inherit;font-size:12px;font-weight:600;line-height:1;display:inline-flex}.Sr3ygG_helpButton:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}.Sr3ygG_helpTipWrap{flex:none;display:inline-flex;position:relative}.Sr3ygG_helpTip{z-index:4;box-sizing:border-box;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);width:max-content;max-width:240px;box-shadow:var(--dsw-shadow-lv3);color:var(--dsw-alias-label-primary);text-align:left;white-space:pre-line;opacity:0;visibility:hidden;pointer-events:none;border-radius:10px;padding:10px 12px;font-size:12px;font-weight:400;line-height:1.5;transition:opacity .12s;position:absolute;top:calc(100% + 8px);left:0}.Sr3ygG_helpTipWrap:hover .Sr3ygG_helpTip,.Sr3ygG_helpTipWrap:focus-within .Sr3ygG_helpTip{opacity:1;visibility:visible}.Sr3ygG_tagCleanupInput{flex:none;width:64px}.Sr3ygG_tagCleanupNotice{color:var(--dsw-alias-label-secondary);margin:0;font-size:12px;line-height:1.4}.Sr3ygG_modalBody{flex-direction:column;gap:8px;min-height:0;display:flex;overflow-y:auto}.Sr3ygG_modalBody>*{flex:none}.Sr3ygG_formSection{border:1px solid var(--dsw-alias-separator-primary);border-radius:10px;flex-direction:column;display:flex;overflow:visible}.Sr3ygG_formSectionHeader{box-sizing:border-box;width:100%;min-height:28px;color:var(--dsw-alias-label-primary);text-align:left;cursor:pointer;background:0 0;border:0;border-radius:9px;align-items:center;gap:8px;padding:6px 10px;font-family:inherit;font-size:12px;font-weight:600;line-height:16px;display:flex;position:relative}.Sr3ygG_formSectionHeader:hover{background:var(--dsw-alias-bg-mask-1)}.Sr3ygG_formSection[data-open=true] .Sr3ygG_formSectionHeader{border-radius:9px 9px 0 0}.Sr3ygG_formSectionHeader:after{content:\"\";width:var(--dsh-tb-hit-size);height:var(--dsh-tb-hit-size);position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)}.Sr3ygG_formSectionChevron{border-top:4px solid #0000;border-bottom:4px solid #0000;border-left:5px solid var(--dsw-alias-label-tertiary);flex:none;width:0;height:0;margin-left:1px;transition:transform .12s}.Sr3ygG_formSection[data-open=true] .Sr3ygG_formSectionChevron{transform:rotate(90deg)}.Sr3ygG_formSectionTitle{text-overflow:ellipsis;white-space:nowrap;flex:0 auto;min-width:0;overflow:hidden}.Sr3ygG_formSectionSummary{min-width:0;color:var(--dsw-alias-label-tertiary);text-align:right;text-overflow:ellipsis;white-space:nowrap;flex:0 auto;margin-left:auto;font-weight:400;overflow:hidden}.Sr3ygG_formSectionBody{border-top:1px solid var(--dsw-alias-separator-primary);flex-direction:column;gap:8px;padding:8px 10px 10px;display:flex}.Sr3ygG_field{flex-direction:column;gap:5px;display:flex}.Sr3ygG_fieldLabel{color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:600}.Sr3ygG_input{box-sizing:border-box;min-height:var(--dsh-tb-control-h);color:var(--dsw-alias-label-primary);background:var(--dsw-specific-input-major);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsh-tb-control-radius);resize:vertical;outline:none;padding:6px 10px;font-family:inherit;font-size:13px}.Sr3ygG_input:focus{border-color:var(--dsw-alias-state-business-primary)}.Sr3ygG_select{box-sizing:border-box;height:var(--dsh-tb-control-h);color:var(--dsw-alias-label-primary);background:var(--dsw-specific-input-major);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsh-tb-control-radius);outline:none;max-width:100%;padding:0 10px;font-family:inherit;font-size:13px}.Sr3ygG_input::placeholder{color:var(--dsw-alias-label-tertiary)}.Sr3ygG_formError{color:var(--dsw-alias-state-error-primary);margin:0;font-size:12px}.Sr3ygG_detail{background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);width:min(960px,100vw - 48px);max-height:calc(100vh - 80px);box-shadow:var(--dsw-shadow-lv3);color:var(--dsw-alias-label-primary);border-radius:14px;flex-direction:column;display:flex;overflow:hidden}.Sr3ygG_detailHeader{z-index:1;border-bottom:1px solid var(--dsw-alias-separator-primary);flex:none;align-items:center;gap:8px;padding:16px 24px;display:flex;position:relative}.Sr3ygG_detailTitle{overflow-wrap:anywhere;flex:1;min-width:0;margin:0;font-size:15px;font-weight:700;line-height:1.4}.Sr3ygG_statusBadge{border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);border-radius:999px;flex:none;padding:2px 10px;font-size:12px}.Sr3ygG_statusBadge[data-status=running]{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}.Sr3ygG_statusBadge[data-status=done]{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}.Sr3ygG_statusBadge[data-status=failed]{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}.Sr3ygG_detailBody{flex-direction:column;flex:1;gap:16px;min-height:0;padding:16px 24px 24px;display:flex;overflow-y:auto}.Sr3ygG_detailColumns{grid-template-columns:minmax(0,1fr);align-items:start;gap:24px;display:grid}.Sr3ygG_detailColumn{flex-direction:column;gap:16px;min-width:0;display:flex}.Sr3ygG_detailFolds{flex-direction:column;gap:8px;min-width:0;display:flex}@media (width>=1024px){.Sr3ygG_detailColumns{grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr)}}.Sr3ygG_detailSection{flex-direction:column;gap:8px;min-width:0;display:flex}.Sr3ygG_detailSection h4{color:var(--dsw-alias-label-secondary);margin:0;font-size:12px;font-weight:700}.Sr3ygG_detailText{color:var(--dsw-alias-label-primary);white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font-size:13px;line-height:1.55}.Sr3ygG_detailBody .Sr3ygG_scheduleInput,.Sr3ygG_detailBody .Sr3ygG_schedulePreset,.Sr3ygG_detailBody .Sr3ygG_promptBlock{font-size:13px}.Sr3ygG_detailBody .Sr3ygG_scheduleZone,.Sr3ygG_detailBody .Sr3ygG_scheduleMeta,.Sr3ygG_detailBody .Sr3ygG_cardTag{font-size:12px}.Sr3ygG_scheduleToggle{color:var(--dsw-alias-label-primary);cursor:pointer;user-select:none;align-items:center;gap:8px;font-size:13px;display:flex}.Sr3ygG_scheduleToggle input{accent-color:var(--dsw-alias-state-business-primary)}.Sr3ygG_scheduleRow{align-items:center;gap:8px;display:flex}.Sr3ygG_scheduleInput{min-width:0;font-family:var(--dsw-font-markdown-code-block-small);flex:1}.Sr3ygG_scheduleInputInvalid,.Sr3ygG_scheduleInputInvalid:focus{border-color:var(--dsw-alias-state-error-primary)}.Sr3ygG_schedulePreset{box-sizing:border-box;height:var(--dsh-tb-control-h);color:var(--dsw-alias-label-primary);background:var(--dsw-specific-input-major);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsh-tb-control-radius);outline:none;flex:none;padding:0 8px}.Sr3ygG_scheduleZone{color:var(--dsw-alias-label-secondary);align-items:center;gap:8px;display:flex}.Sr3ygG_scheduleZone select{flex:1;min-width:0}.Sr3ygG_scheduleMeta{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;margin:0}.Sr3ygG_promptBlock{line-height:1.5;font-family:var(--dsw-font-markdown-code-block-small);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-markdown-code-block);border:1px solid var(--dsw-alias-border-l1);white-space:pre-wrap;overflow-wrap:anywhere;border-radius:8px;max-height:240px;margin:0;padding:10px 12px;overflow-y:auto}.Sr3ygG_clampBody{position:relative}.Sr3ygG_clampBody[data-clamped=true]{max-height:160px;overflow:hidden}.Sr3ygG_clampBody[data-clamped=true]:after{content:\"\";pointer-events:none;background:linear-gradient(to bottom, transparent, var(--dsw-alias-bg-base));height:44px;position:absolute;bottom:0;left:0;right:0}.Sr3ygG_clampToggle{align-self:flex-start}.Sr3ygG_executionLog{flex-direction:column;gap:8px;min-width:0;display:flex}.Sr3ygG_executionList{flex-direction:column;gap:8px;min-width:0;margin:0;padding:0;list-style:none;display:flex}.Sr3ygG_executionExtra{flex-direction:column;gap:8px;min-width:0;display:flex}.Sr3ygG_executionRow{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;flex-direction:column;gap:8px;min-width:0;padding:10px 12px;display:flex}.Sr3ygG_executionRowHead{flex-wrap:wrap;align-items:center;gap:8px;min-width:0;display:flex}.Sr3ygG_executionRowEvidence{flex-direction:column;gap:6px;min-width:0;display:flex}.Sr3ygG_executionBadge{color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-state-warn-secondary);border-radius:999px;flex:none;padding:1px 8px;font-size:12px;font-weight:600;line-height:18px}.Sr3ygG_executionBadge[data-result=succeeded]{color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-state-success-secondary)}.Sr3ygG_executionBadge[data-result=failed]{color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-state-error-secondary)}.Sr3ygG_executionBadge[data-result=cancelled]{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover)}.Sr3ygG_executionTimes{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;font-size:12px;line-height:1.5}.Sr3ygG_executionError{color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere;font-size:12px;line-height:1.5}.Sr3ygG_executionSession{color:var(--dsw-alias-state-business-primary);cursor:pointer;white-space:nowrap;background:0 0;border:none;align-items:center;gap:4px;margin-left:auto;padding:0 2px;font-family:inherit;font-size:12px;display:inline-flex;position:relative}.Sr3ygG_executionSession:after{content:\"\";width:100%;height:var(--dsh-tb-hit-size);position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)}.Sr3ygG_executionSession:hover{text-decoration:underline}.Sr3ygG_executionDisclosure{align-self:flex-start;align-items:center;gap:6px;display:inline-flex}.Sr3ygG_disclosureChevron{width:5px;height:5px;transition:transform .12s var(--dsh-tb-ease);border-bottom:1.5px solid;border-right:1.5px solid;flex:none;transform:rotate(45deg)}.Sr3ygG_disclosureChevron[data-open=true]{transform:rotate(225deg)}.Sr3ygG_verifyReport{flex-direction:column;gap:8px;min-width:0;display:flex}.Sr3ygG_verifyBadge{max-width:100%;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover);border:1px solid var(--dsw-alias-border-l2);cursor:pointer;border-radius:999px;align-self:flex-start;align-items:center;gap:6px;padding:2px 10px;font-family:inherit;font-size:12px;font-weight:600;line-height:18px;display:inline-flex;position:relative}.Sr3ygG_verifyBadge:after{content:\"\";height:var(--dsh-tb-hit-size);position:absolute;top:50%;left:0;right:0;transform:translateY(-50%)}.Sr3ygG_verifyBadge[data-tone=warn]{color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-state-warn-secondary);border-color:#0000}.Sr3ygG_verifyBadge[data-tone=success]{color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-state-success-secondary);border-color:#0000}.Sr3ygG_verifyBadge[data-tone=error]{color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-state-error-secondary);border-color:#0000}.Sr3ygG_verifyVerdict{overflow-wrap:anywhere;font-weight:700}.Sr3ygG_verifyPanel{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;flex-direction:column;gap:8px;min-width:0;padding:10px 12px;display:flex}.Sr3ygG_attemptRow{background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;flex-direction:column;gap:6px;min-width:0;padding:8px 10px;display:flex}.Sr3ygG_attemptHead{flex-wrap:wrap;align-items:center;gap:8px;min-width:0;display:flex}.Sr3ygG_referenceList{flex-direction:column;gap:6px;min-width:0;margin:0;padding:0;list-style:none;display:flex}.Sr3ygG_referenceRow{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;font-size:12px}.Sr3ygG_menuRoot{flex:none;display:inline-flex;position:relative}.Sr3ygG_menuChevron{width:5px;height:5px;transition:transform .12s var(--dsh-tb-ease);border-bottom:1.5px solid;border-right:1.5px solid;flex:none;margin-top:-3px;transform:rotate(45deg)}.Sr3ygG_menuChevron[data-open=true]{margin-top:0;transform:rotate(225deg)}.Sr3ygG_menuPanel{z-index:20;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);min-width:180px;box-shadow:var(--dsw-shadow-lv2);border-radius:10px;flex-direction:column;padding:4px;display:flex;position:absolute;top:calc(100% + 4px);left:0}.Sr3ygG_detailHeader .Sr3ygG_menuPanel{left:auto;right:0}.Sr3ygG_menuItem{min-height:var(--dsh-tb-hit-size);color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;white-space:nowrap;background:0 0;border:none;border-radius:8px;align-items:center;padding:0 10px;font-family:inherit;font-size:13px;display:flex}.Sr3ygG_menuItem:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}.Sr3ygG_menuItem:disabled{opacity:.45;cursor:default}.Sr3ygG_detailFooter{border-top:1px solid var(--dsw-alias-separator-primary);flex:none;align-items:center;gap:8px;padding:16px 24px;display:flex}.Sr3ygG_detailMeta{color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere;font-size:12px}.Sr3ygG_detailFooter>.Sr3ygG_detailMeta{margin-left:0}.Sr3ygG_detailStamp{text-align:end;margin-left:auto}.Sr3ygG_executionExtra,.Sr3ygG_verifyPanel,.Sr3ygG_detailBody .Sr3ygG_formSectionBody{animation:Sr3ygG_dshTbRowsIn var(--dsh-tb-motion-enter) var(--dsh-tb-ease) both}.Sr3ygG_executionExtra[data-execution-fold=closing],.Sr3ygG_verifyPanel[data-state=closing],.Sr3ygG_detailBody .Sr3ygG_formSectionBody[data-state=closing]{animation:Sr3ygG_dshTbRowsOut var(--dsh-tb-motion-close) var(--dsh-tb-ease) both}.Sr3ygG_formSectionBody{animation:Sr3ygG_dshTbRowsIn var(--dsh-tb-motion-enter) var(--dsh-tb-ease) both}.Sr3ygG_formSectionBody[data-state=closing]{animation:Sr3ygG_dshTbRowsOut var(--dsh-tb-motion-close) var(--dsh-tb-ease) both}@keyframes Sr3ygG_dshTbRowsIn{0%{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:translateY(0)}}@keyframes Sr3ygG_dshTbRowsOut{0%{opacity:1;transform:translateY(0)}to{opacity:0;transform:translateY(-6px)}}@keyframes Sr3ygG_dshTbFadeIn{0%{opacity:0}to{opacity:1}}@keyframes Sr3ygG_dshTbFadeOut{0%{opacity:1}to{opacity:0}}@media (prefers-reduced-motion:reduce){.Sr3ygG_executionExtra,.Sr3ygG_verifyPanel,.Sr3ygG_detailBody .Sr3ygG_formSectionBody{animation:Sr3ygG_dshTbFadeIn var(--dsh-tb-motion-close) linear both}.Sr3ygG_executionExtra[data-execution-fold=closing],.Sr3ygG_verifyPanel[data-state=closing],.Sr3ygG_detailBody .Sr3ygG_formSectionBody[data-state=closing]{animation:Sr3ygG_dshTbFadeOut var(--dsh-tb-motion-close) linear both}.Sr3ygG_formSectionBody{animation:Sr3ygG_dshTbFadeIn var(--dsh-tb-motion-close) linear both}.Sr3ygG_formSectionBody[data-state=closing]{animation:Sr3ygG_dshTbFadeOut var(--dsh-tb-motion-close) linear both}}.Sr3ygG_detailBody .Sr3ygG_formSection{min-width:0;overflow:visible}.Sr3ygG_detailBody .Sr3ygG_formSectionHeader{box-sizing:border-box;border-radius:9px;min-height:28px;padding:4px 10px;font-size:12px;line-height:16px;position:relative}.Sr3ygG_detailBody .Sr3ygG_formSection[data-open=true] .Sr3ygG_formSectionHeader{border-radius:9px 9px 0 0}.Sr3ygG_detailBody .Sr3ygG_formSectionHeader:after{content:\"\";width:var(--dsh-tb-hit-size);height:var(--dsh-tb-hit-size);position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)}.Sr3ygG_detailBody .Sr3ygG_formSectionTitle{text-overflow:ellipsis;white-space:nowrap;flex:0 auto;min-width:0;overflow:hidden}.Sr3ygG_detailBody .Sr3ygG_formSectionSummary{flex:0 auto;min-width:0;margin-left:auto}.Sr3ygG_detailBody .Sr3ygG_formSectionBody{gap:8px}@container Sr3ygG_task-board-view (width<=768px){.Sr3ygG_board{gap:10px;padding:10px}.Sr3ygG_boardHeader{align-items:center}.Sr3ygG_backButton{flex:none;padding-inline:6px}.Sr3ygG_backButton>.Sr3ygG_toolLabel{display:none}.Sr3ygG_boardTitle{text-overflow:ellipsis;flex:none;max-width:45%;overflow:hidden}.Sr3ygG_boardHeader>.Sr3ygG_detailMeta{flex:1 0 100%;margin-left:0}.Sr3ygG_boardTools{overscroll-behavior-inline:contain;scrollbar-width:none;-ms-overflow-style:none;overflow:auto hidden}.Sr3ygG_boardTools::-webkit-scrollbar{display:none}.Sr3ygG_projectFilter>.Sr3ygG_projectFilterLabel{display:none}.Sr3ygG_projectFilter>.Sr3ygG_select{inline-size:100%;min-inline-size:0;padding-inline:6px}.Sr3ygG_toolLabel{display:none}.Sr3ygG_toolGlyph{display:inline-flex}.Sr3ygG_boardTools>.Sr3ygG_toolbarTagFilter[data-active=true]>summary{color:var(--dsw-alias-label-primary-foreground);background:var(--dsw-alias-button-primary-fill);border-color:#0000}.Sr3ygG_columns{scroll-snap-type:inline mandatory;scrollbar-width:none;-webkit-overflow-scrolling:touch;grid-auto-columns:86cqw;gap:10px;padding-inline:2px 14cqw;scroll-padding-inline:2px}.Sr3ygG_columns::-webkit-scrollbar{display:none}.Sr3ygG_column{scroll-snap-align:start;scroll-snap-stop:always}}@container Sr3ygG_task-board-view (width<=720px){.Sr3ygG_boardHeader>.Sr3ygG_detailMeta{text-overflow:ellipsis;white-space:nowrap;overflow:hidden}}@container Sr3ygG_task-board-view (width<=600px){.Sr3ygG_board{padding-inline:8px}}@media (width<=768px){[data-dsh-taskboard-view]{height:100dvh}.Sr3ygG_card,.Sr3ygG_primaryButton,.Sr3ygG_ghostButton,.Sr3ygG_dangerButton,.Sr3ygG_iconButton,.Sr3ygG_linkButton,.Sr3ygG_search,.Sr3ygG_input,.Sr3ygG_select,.Sr3ygG_schedulePreset,.Sr3ygG_scheduleToggle{min-height:44px}.Sr3ygG_search,.Sr3ygG_input,.Sr3ygG_select,.Sr3ygG_schedulePreset{box-sizing:border-box;font-size:16px}.Sr3ygG_modalBackdrop{justify-content:stretch;align-items:stretch;width:100vw;height:100dvh}.Sr3ygG_modal,.Sr3ygG_detail{box-sizing:border-box;border:0;border-radius:0;width:100vw;height:100dvh;max-height:none}.Sr3ygG_modal{padding-top:max(16px, env(safe-area-inset-top));padding-right:max(16px, env(safe-area-inset-right));padding-bottom:max(16px, env(safe-area-inset-bottom));padding-left:max(16px, env(safe-area-inset-left))}.Sr3ygG_modalFooter{z-index:1;background:var(--dsw-alias-bg-base);flex-wrap:wrap;padding-top:8px;position:sticky;bottom:0}.Sr3ygG_modalFooter>button{flex:120px}.Sr3ygG_detailHeader{padding-top:max(16px, env(safe-area-inset-top));padding-right:max(16px, env(safe-area-inset-right));padding-left:max(16px, env(safe-area-inset-left));flex-wrap:wrap}.Sr3ygG_detailTitle{min-width:0}.Sr3ygG_detailColumns{grid-template-columns:minmax(0,1fr);gap:16px}.Sr3ygG_detailColumn{gap:16px}.Sr3ygG_detailBody{overscroll-behavior-y:contain;padding-right:max(16px, env(safe-area-inset-right));padding-left:max(16px, env(safe-area-inset-left))}.Sr3ygG_detailFooter{padding-right:max(16px, env(safe-area-inset-right));padding-bottom:max(16px, env(safe-area-inset-bottom));padding-left:max(16px, env(safe-area-inset-left));flex-wrap:wrap}.Sr3ygG_menuPanel{min-width:200px}.Sr3ygG_detailFooter>button{flex:96px}.Sr3ygG_detailFooter>.Sr3ygG_detailMeta{text-align:end;flex:1 0 100%;margin-left:0}.Sr3ygG_scheduleRow{flex-direction:column;align-items:stretch}.Sr3ygG_schedulePreset{width:100%}}.Sr3ygG_primaryButton:focus-visible,.Sr3ygG_ghostButton:focus-visible,.Sr3ygG_dangerButton:focus-visible,.Sr3ygG_iconButton:focus-visible,.Sr3ygG_linkButton:focus-visible,.Sr3ygG_menuItem:focus-visible,.Sr3ygG_verifyBadge:focus-visible,.Sr3ygG_executionSession:focus-visible,.Sr3ygG_search:focus-visible,.Sr3ygG_input:focus-visible,.Sr3ygG_select:focus-visible,.Sr3ygG_schedulePreset:focus-visible,.Sr3ygG_scheduleToggle input:focus-visible,.Sr3ygG_formSectionHeader:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}.Sr3ygG_primaryButton,.Sr3ygG_ghostButton,.Sr3ygG_dangerButton,.Sr3ygG_iconButton,.Sr3ygG_linkButton,.Sr3ygG_menuItem,.Sr3ygG_verifyBadge,.Sr3ygG_executionSession,.Sr3ygG_search,.Sr3ygG_input,.Sr3ygG_select,.Sr3ygG_schedulePreset,.Sr3ygG_scheduleToggle input,.Sr3ygG_formSectionHeader,.Sr3ygG_formSectionChevron{transition:background-color .12s,color .12s,border-color .12s,outline-color .12s,box-shadow .12s,transform .12s}.Sr3ygG_card:active{box-shadow:var(--dsw-shadow-lv1);transform:translateY(0)}.Sr3ygG_primaryButton:active:not(:disabled),.Sr3ygG_ghostButton:active:not(:disabled),.Sr3ygG_dangerButton:active:not(:disabled),.Sr3ygG_iconButton:active:not(:disabled),.Sr3ygG_linkButton:active:not(:disabled){transform:translateY(1px)}.Sr3ygG_iconButton:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}.Sr3ygG_linkButton:hover:not(:disabled){text-decoration:underline}.Sr3ygG_iconButton:disabled,.Sr3ygG_linkButton:disabled{opacity:.45;cursor:default}.Sr3ygG_search:focus,.Sr3ygG_select:focus,.Sr3ygG_schedulePreset:focus{border-color:var(--dsw-alias-state-business-primary)}.Sr3ygG_scheduleToggle input{margin:0}@media (prefers-reduced-motion:reduce){.Sr3ygG_card,.Sr3ygG_primaryButton,.Sr3ygG_ghostButton,.Sr3ygG_dangerButton,.Sr3ygG_iconButton,.Sr3ygG_linkButton,.Sr3ygG_menuItem,.Sr3ygG_verifyBadge,.Sr3ygG_executionSession,.Sr3ygG_disclosureChevron,.Sr3ygG_menuChevron,.Sr3ygG_search,.Sr3ygG_input,.Sr3ygG_select,.Sr3ygG_schedulePreset,.Sr3ygG_scheduleToggle input,.Sr3ygG_formSectionHeader,.Sr3ygG_formSectionChevron{transition:none}.Sr3ygG_cardSpinner{animation:none}.Sr3ygG_modalBackdrop,.Sr3ygG_modal,.Sr3ygG_detail{animation:Sr3ygG_dshTbBackdropIn var(--dsh-tb-motion-close) linear both}.Sr3ygG_modalBackdrop[data-state=closing],.Sr3ygG_modalBackdrop[data-state=closing] .Sr3ygG_modal,.Sr3ygG_modalBackdrop[data-state=closing] .Sr3ygG_detail{animation:Sr3ygG_dshTbBackdropOut var(--dsh-tb-motion-close) linear both}}.Sr3ygG_cardTags{flex-wrap:wrap;gap:4px;display:flex}.Sr3ygG_cardTags:empty{display:none}.Sr3ygG_cardTag{border:1px solid var(--dsh-task-tag-border);background:var(--dsh-task-tag-fill);max-width:100%;color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap;border-radius:999px;padding:0 8px;font-size:12px;line-height:1.5;overflow:hidden}.Sr3ygG_tagFilter{flex-wrap:wrap;flex:none;align-items:center;gap:8px;margin:0;display:flex}.Sr3ygG_tagFilterLabel{color:var(--dsw-alias-label-tertiary);font-size:12px}.Sr3ygG_tagChip{border:1px solid var(--dsh-task-tag-border);color:var(--dsw-alias-label-secondary);cursor:pointer;font-family:inherit;font-size:12px;line-height:var(--dsh-tb-card-row);background:0 0;border-radius:999px;padding:1px 9px;position:relative}.Sr3ygG_tagChip:after{content:\"\";width:var(--dsh-tb-hit-size);height:var(--dsh-tb-hit-size);position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)}.Sr3ygG_tagChip:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}.Sr3ygG_tagChip[data-active=true]{background:var(--dsh-task-tag-fill);color:var(--dsw-alias-label-primary)}.Sr3ygG_cardTag[data-tag-tone=\"0\"],.Sr3ygG_tagChip[data-tag-tone=\"0\"]{--dsh-task-tag-fill:#4e93e82e;--dsh-task-tag-border:#4e93e866}.Sr3ygG_cardTag[data-tag-tone=\"1\"],.Sr3ygG_tagChip[data-tag-tone=\"1\"]{--dsh-task-tag-fill:#2ea36a2e;--dsh-task-tag-border:#2ea36a66}.Sr3ygG_cardTag[data-tag-tone=\"2\"],.Sr3ygG_tagChip[data-tag-tone=\"2\"]{--dsh-task-tag-fill:#d08a2a2e;--dsh-task-tag-border:#d08a2a66}.Sr3ygG_cardTag[data-tag-tone=\"3\"],.Sr3ygG_tagChip[data-tag-tone=\"3\"]{--dsh-task-tag-fill:#b456c82e;--dsh-task-tag-border:#b456c866}.Sr3ygG_cardTag[data-tag-tone=\"4\"],.Sr3ygG_tagChip[data-tag-tone=\"4\"]{--dsh-task-tag-fill:#cf5f7a2e;--dsh-task-tag-border:#cf5f7a66}.Sr3ygG_cardTag[data-tag-tone=\"5\"],.Sr3ygG_tagChip[data-tag-tone=\"5\"]{--dsh-task-tag-fill:#4a9fb52e;--dsh-task-tag-border:#4a9fb566}.Sr3ygG_fieldHint{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:1.4}.Sr3ygG_tagRow{align-items:center;gap:6px;display:flex}.Sr3ygG_tagRow .Sr3ygG_input{flex:1 1 0;min-width:0}.Sr3ygG_tagRow .Sr3ygG_ghostButton{flex:none}.Sr3ygG_tagAddButton{align-self:flex-start}.Sr3ygG_attachmentDrop{border:1px dashed var(--dsw-alias-border-secondary);border-radius:8px;flex-wrap:wrap;align-items:center;gap:8px;margin-top:6px;padding:10px 12px;display:flex}.Sr3ygG_attachmentDrop[data-state=active]{border-color:var(--dsw-alias-border-focus);background:var(--dsw-alias-surface-raised)}.Sr3ygG_attachmentDropHint{min-width:0;color:var(--dsw-alias-label-tertiary);flex:12em;font-size:12px;line-height:1.4}.Sr3ygG_attachmentList{flex-direction:column;gap:6px;margin:8px 0 0;padding:0;list-style:none;display:flex}.Sr3ygG_attachmentRow{border:1px solid var(--dsw-alias-border-subtle);border-radius:6px;align-items:center;gap:8px;padding:4px 6px;display:flex}.Sr3ygG_attachmentThumb{object-fit:cover;background:var(--dsw-alias-surface-raised);border-radius:4px;flex:none;width:40px;height:40px}.Sr3ygG_attachmentName{overflow-wrap:anywhere;flex:1 1 0;min-width:0;font-size:13px;line-height:1.4}.Sr3ygG_attachmentMeta{color:var(--dsw-alias-label-tertiary);font-size:12px}.Sr3ygG_projectFilter{flex:none;align-items:center;gap:6px;display:flex}.Sr3ygG_projectFilterLabel{color:var(--dsw-alias-label-secondary);white-space:nowrap;font-size:12px}.Sr3ygG_projectDialog{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);border-radius:10px;flex-direction:column;flex:none;gap:8px;margin-bottom:8px;padding:10px 12px;display:flex}.Sr3ygG_projectDialogActions{justify-content:flex-end;gap:8px;display:flex}.Sr3ygG_aiParse{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);border-radius:10px;flex-direction:column;gap:6px;padding:10px 12px;display:flex}.Sr3ygG_aiParseRow{align-items:center;gap:8px;display:flex}.Sr3ygG_aiParseRow .Sr3ygG_select{flex:1 1 0;min-width:0}.Sr3ygG_aiParseRow .Sr3ygG_ghostButton,.Sr3ygG_aiParseRow .Sr3ygG_primaryButton{flex:none}.Sr3ygG_cardSubtask{background:var(--dsw-alias-interactive-bg-hover);max-width:100%;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:var(--dsh-tb-card-row);text-overflow:ellipsis;white-space:nowrap;border-radius:999px;padding:0 8px;overflow:hidden}.Sr3ygG_cardSubtask[data-tone=failed]{color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-state-error-secondary)}.Sr3ygG_cardSubtask[data-tone=running]{color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-state-warn-secondary)}.Sr3ygG_cardSubtask[data-tone=done]{color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-state-success-secondary)}.Sr3ygG_subtaskList{flex-direction:column;gap:6px;margin:0;padding:0;list-style:none;display:flex}.Sr3ygG_subtaskRow{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;flex-wrap:wrap;align-items:center;gap:10px;padding:6px 10px;display:flex}.Sr3ygG_subtaskRow .Sr3ygG_linkButton:first-child{text-align:left;overflow-wrap:anywhere;flex:auto;min-width:0}.Sr3ygG_subtaskAddRow{flex-wrap:wrap;gap:8px;display:flex}.Sr3ygG_pickList{flex-direction:column;gap:6px;max-height:320px;margin:0;padding:0;list-style:none;display:flex;overflow-y:auto}.Sr3ygG_pickRow{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;align-items:center;gap:10px;padding:6px 10px;display:flex}.Sr3ygG_pickTitle{min-width:0;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;flex:auto;font-size:13px}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardHeader{flex-wrap:wrap;min-inline-size:0}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools{flex-wrap:wrap!important;flex:auto!important;align-items:center!important;gap:8px!important;inline-size:auto!important;min-inline-size:0!important;margin:0!important;display:flex!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools>button{inline-size:auto!important;min-inline-size:max-content!important;min-block-size:var(--dsh-tb-control-h)!important;white-space:nowrap!important;flex:none!important;block-size:auto!important;padding:0 12px!important;font-size:13px!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools>label{flex:0 160px!important;min-inline-size:120px!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools>input{max-inline-size:280px;flex:160px!important;min-inline-size:120px!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_toolbarTagFilter{background:0 0!important;border:0!important;flex:none!important;align-self:center!important;block-size:auto!important;inline-size:auto!important;margin:0!important;padding:0!important;position:relative!important;overflow:visible!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_toolbarTagFilter>summary{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsh-tb-control-radius);cursor:pointer;gap:6px;list-style:none;inline-size:auto!important;block-size:var(--dsh-tb-control-h)!important;white-space:nowrap!important;align-items:center!important;padding:0 10px!important;font-size:12px!important;line-height:1!important;display:inline-flex!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_toolbarTagFilter>summary:before{display:none!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_toolbarTagChevron{flex:none;align-items:center;display:inline-flex;transform:rotate(-90deg)}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_toolbarTagFilter>summary:after{display:none!important}.Sr3ygG_toolbarTagOptions{z-index:30;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base));border-radius:8px;flex-wrap:wrap;align-items:center;gap:8px;max-block-size:min(50dvh,400px);inline-size:min(320px,100cqw - 32px);padding:12px;display:flex;position:absolute;inset-block-start:calc(100% + 6px);inset-inline-end:0;overflow:auto;box-shadow:0 6px 20px #00000029}@container Sr3ygG_task-board-view (width<=768px){[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardHeader{flex-wrap:nowrap!important;gap:8px!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools{flex-wrap:nowrap!important;flex:auto!important;justify-content:flex-start!important;gap:6px!important;min-inline-size:0!important;margin:0!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools>*{flex:none!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools>input{box-sizing:border-box;flex:84px!important;min-inline-size:64px!important;max-inline-size:180px!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools>label{box-sizing:border-box;flex:0 auto!important;min-inline-size:0!important;max-inline-size:116px!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools>button,[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_toolbarTagFilter>summary{justify-content:center!important;gap:0!important;min-block-size:34px!important;inline-size:34px!important;min-inline-size:34px!important;padding-inline:0!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools>.Sr3ygG_primaryButton{order:-1!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_toolbarTagChevron{display:none!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_toolbarTagOptions{border-radius:14px 14px 0 0;max-block-size:min(50dvh,420px)!important;inline-size:auto!important;padding:14px 14px max(14px, env(safe-area-inset-bottom))!important;position:fixed!important;inset-block:auto 0!important;inset-inline:0!important}}@container Sr3ygG_task-board-view (width<=480px){[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools{gap:4px!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools>button,[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_toolbarTagFilter>summary{min-block-size:32px!important;inline-size:32px!important;min-inline-size:32px!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools>label{min-inline-size:60px!important;max-inline-size:96px!important}[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools>input{min-inline-size:64px!important}}@media (pointer:coarse){[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_boardTools>button,[data-dsh-taskboard-board][data-dsh-toolbar-layout=compact] .Sr3ygG_toolbarTagFilter>summary{min-block-size:44px!important}}", document.head.appendChild(tag);
		}
		var board_module_default = {
			aiParse: "Sr3ygG_aiParse",
			aiParseRow: "Sr3ygG_aiParseRow",
			attachmentDrop: "Sr3ygG_attachmentDrop",
			attachmentDropHint: "Sr3ygG_attachmentDropHint",
			attachmentList: "Sr3ygG_attachmentList",
			attachmentMeta: "Sr3ygG_attachmentMeta",
			attachmentName: "Sr3ygG_attachmentName",
			attachmentRow: "Sr3ygG_attachmentRow",
			attachmentThumb: "Sr3ygG_attachmentThumb",
			attemptHead: "Sr3ygG_attemptHead",
			attemptRow: "Sr3ygG_attemptRow",
			backButton: "Sr3ygG_backButton",
			board: "Sr3ygG_board",
			boardHeader: "Sr3ygG_boardHeader",
			boardTitle: "Sr3ygG_boardTitle",
			boardTools: "Sr3ygG_boardTools",
			card: "Sr3ygG_card",
			cardAction: "Sr3ygG_cardAction",
			cardDecoration: "Sr3ygG_cardDecoration",
			cardExcerpt: "Sr3ygG_cardExcerpt",
			cardGroup: "Sr3ygG_cardGroup",
			cardGroupCount: "Sr3ygG_cardGroupCount",
			cardGroupHeader: "Sr3ygG_cardGroupHeader",
			cardKind: "Sr3ygG_cardKind",
			cardMeta: "Sr3ygG_cardMeta",
			cardOpen: "Sr3ygG_cardOpen",
			cardResult: "Sr3ygG_cardResult",
			cardRun: "Sr3ygG_cardRun",
			cardRunningLabel: "Sr3ygG_cardRunningLabel",
			cardRuns: "Sr3ygG_cardRuns",
			cards: "Sr3ygG_cards",
			cardSchedule: "Sr3ygG_cardSchedule",
			cardSession: "Sr3ygG_cardSession",
			cardSpinner: "Sr3ygG_cardSpinner",
			cardSpinnerSlot: "Sr3ygG_cardSpinnerSlot",
			cardStatus: "Sr3ygG_cardStatus",
			cardStatusText: "Sr3ygG_cardStatusText",
			cardStatusTrail: "Sr3ygG_cardStatusTrail",
			cardSubtask: "Sr3ygG_cardSubtask",
			cardTag: "Sr3ygG_cardTag",
			cardTags: "Sr3ygG_cardTags",
			cardTime: "Sr3ygG_cardTime",
			cardTitle: "Sr3ygG_cardTitle",
			cardTitleRow: "Sr3ygG_cardTitleRow",
			clampBody: "Sr3ygG_clampBody",
			clampToggle: "Sr3ygG_clampToggle",
			column: "Sr3ygG_column",
			columnCount: "Sr3ygG_columnCount",
			columnEmpty: "Sr3ygG_columnEmpty",
			columnHeader: "Sr3ygG_columnHeader",
			columns: "Sr3ygG_columns",
			columnTitle: "Sr3ygG_columnTitle",
			confirmMessage: "Sr3ygG_confirmMessage",
			dangerButton: "Sr3ygG_dangerButton",
			densityToggle: "Sr3ygG_densityToggle",
			detail: "Sr3ygG_detail",
			detailBody: "Sr3ygG_detailBody",
			detailColumn: "Sr3ygG_detailColumn",
			detailColumns: "Sr3ygG_detailColumns",
			detailFolds: "Sr3ygG_detailFolds",
			detailFooter: "Sr3ygG_detailFooter",
			detailHeader: "Sr3ygG_detailHeader",
			detailMeta: "Sr3ygG_detailMeta",
			detailSection: "Sr3ygG_detailSection",
			detailStamp: "Sr3ygG_detailStamp",
			detailText: "Sr3ygG_detailText",
			detailTitle: "Sr3ygG_detailTitle",
			disclosureChevron: "Sr3ygG_disclosureChevron",
			dshTbBackdropIn: "Sr3ygG_dshTbBackdropIn",
			dshTbBackdropOut: "Sr3ygG_dshTbBackdropOut",
			dshTbFadeIn: "Sr3ygG_dshTbFadeIn",
			dshTbFadeOut: "Sr3ygG_dshTbFadeOut",
			dshTbRowsIn: "Sr3ygG_dshTbRowsIn",
			dshTbRowsOut: "Sr3ygG_dshTbRowsOut",
			dshTbSpin: "Sr3ygG_dshTbSpin",
			dshTbSurfaceIn: "Sr3ygG_dshTbSurfaceIn",
			dshTbSurfaceOut: "Sr3ygG_dshTbSurfaceOut",
			executionBadge: "Sr3ygG_executionBadge",
			executionDisclosure: "Sr3ygG_executionDisclosure",
			executionError: "Sr3ygG_executionError",
			executionExtra: "Sr3ygG_executionExtra",
			executionList: "Sr3ygG_executionList",
			executionLog: "Sr3ygG_executionLog",
			executionRow: "Sr3ygG_executionRow",
			executionRowEvidence: "Sr3ygG_executionRowEvidence",
			executionRowHead: "Sr3ygG_executionRowHead",
			executionSession: "Sr3ygG_executionSession",
			executionTimes: "Sr3ygG_executionTimes",
			field: "Sr3ygG_field",
			fieldHint: "Sr3ygG_fieldHint",
			fieldLabel: "Sr3ygG_fieldLabel",
			formError: "Sr3ygG_formError",
			formSection: "Sr3ygG_formSection",
			formSectionBody: "Sr3ygG_formSectionBody",
			formSectionChevron: "Sr3ygG_formSectionChevron",
			formSectionHeader: "Sr3ygG_formSectionHeader",
			formSectionSummary: "Sr3ygG_formSectionSummary",
			formSectionTitle: "Sr3ygG_formSectionTitle",
			ghostButton: "Sr3ygG_ghostButton",
			helpButton: "Sr3ygG_helpButton",
			helpTip: "Sr3ygG_helpTip",
			helpTipWrap: "Sr3ygG_helpTipWrap",
			iconButton: "Sr3ygG_iconButton",
			input: "Sr3ygG_input",
			linkButton: "Sr3ygG_linkButton",
			menuChevron: "Sr3ygG_menuChevron",
			menuItem: "Sr3ygG_menuItem",
			menuPanel: "Sr3ygG_menuPanel",
			menuRoot: "Sr3ygG_menuRoot",
			modal: "Sr3ygG_modal",
			modalBackdrop: "Sr3ygG_modalBackdrop",
			modalBody: "Sr3ygG_modalBody",
			modalFooter: "Sr3ygG_modalFooter",
			modalHeader: "Sr3ygG_modalHeader",
			modalTitle: "Sr3ygG_modalTitle",
			pickList: "Sr3ygG_pickList",
			pickRow: "Sr3ygG_pickRow",
			pickTitle: "Sr3ygG_pickTitle",
			primaryButton: "Sr3ygG_primaryButton",
			projectDialog: "Sr3ygG_projectDialog",
			projectDialogActions: "Sr3ygG_projectDialogActions",
			projectFilter: "Sr3ygG_projectFilter",
			projectFilterLabel: "Sr3ygG_projectFilterLabel",
			promptBlock: "Sr3ygG_promptBlock",
			referenceList: "Sr3ygG_referenceList",
			referenceRow: "Sr3ygG_referenceRow",
			scheduleInput: "Sr3ygG_scheduleInput",
			scheduleInputInvalid: "Sr3ygG_scheduleInputInvalid",
			scheduleMeta: "Sr3ygG_scheduleMeta",
			schedulePreset: "Sr3ygG_schedulePreset",
			scheduleRow: "Sr3ygG_scheduleRow",
			scheduleToggle: "Sr3ygG_scheduleToggle",
			scheduleZone: "Sr3ygG_scheduleZone",
			search: "Sr3ygG_search",
			select: "Sr3ygG_select",
			sourceGroup: "Sr3ygG_sourceGroup",
			sourceGroupHeader: "Sr3ygG_sourceGroupHeader",
			sourceGroupLabel: "Sr3ygG_sourceGroupLabel",
			statusBadge: "Sr3ygG_statusBadge",
			statusDot: "Sr3ygG_statusDot",
			subtaskAddRow: "Sr3ygG_subtaskAddRow",
			subtaskList: "Sr3ygG_subtaskList",
			subtaskRow: "Sr3ygG_subtaskRow",
			tagAddButton: "Sr3ygG_tagAddButton",
			tagChip: "Sr3ygG_tagChip",
			tagCleanup: "Sr3ygG_tagCleanup",
			tagCleanupInput: "Sr3ygG_tagCleanupInput",
			tagCleanupNotice: "Sr3ygG_tagCleanupNotice",
			tagFilter: "Sr3ygG_tagFilter",
			tagFilterLabel: "Sr3ygG_tagFilterLabel",
			tagManageCount: "Sr3ygG_tagManageCount",
			tagManageInput: "Sr3ygG_tagManageInput",
			tagManageList: "Sr3ygG_tagManageList",
			tagManageMerge: "Sr3ygG_tagManageMerge",
			tagManageName: "Sr3ygG_tagManageName",
			tagManageRow: "Sr3ygG_tagManageRow",
			tagRow: "Sr3ygG_tagRow",
			"task-board-view": "Sr3ygG_task-board-view",
			toolbarTagChevron: "Sr3ygG_toolbarTagChevron",
			toolbarTagFilter: "Sr3ygG_toolbarTagFilter",
			toolbarTagOptions: "Sr3ygG_toolbarTagOptions",
			toolGlyph: "Sr3ygG_toolGlyph",
			toolLabel: "Sr3ygG_toolLabel",
			verifyBadge: "Sr3ygG_verifyBadge",
			verifyPanel: "Sr3ygG_verifyPanel",
			verifyReport: "Sr3ygG_verifyReport",
			verifyVerdict: "Sr3ygG_verifyVerdict"
		};
		// src/client/board/icons.tsx
		/** Stroke geometry shared by every board glyph. */
		let GLYPH = {
			viewBox: "0 0 16 16",
			fill: "none",
			stroke: "currentColor",
			strokeWidth: 1.3,
			strokeLinecap: "round",
			strokeLinejoin: "round",
			"aria-hidden": !0
		};
		/** Render one board glyph through the shared stroke recipe. */
		function Glyph({ size = 14, children }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				...GLYPH,
				width: size,
				height: size,
				children
			});
		}
		/** Leave the board: the back-to-chat chevron. */
		function IconChevronLeft(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, {
				...props,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M10 3.5 5.5 8 10 12.5" })
			});
		}
		/** Dismiss a transient surface. */
		function IconClose(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, {
				...props,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M4.5 4.5l7 7M11.5 4.5l-7 7" })
			});
		}
		/** Add: create a task, a label row, or a subtask. */
		function IconPlus(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, {
				...props,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8 3.5v9M3.5 8h9" })
			});
		}
		/** Open the execution's session transcript. */
		function IconSession(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Glyph, {
				...props,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
					x: "2.2",
					y: "3.2",
					width: "11.6",
					height: "9.6",
					rx: "1.6"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M5.3 6.6l1.9 1.7-1.9 1.7M8.8 10h2.4" })]
			});
		}
		/** Switch a column to single-line cards. */
		function IconCompactRows(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, {
				...props,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M3 4.5h10M3 8h10M3 11.5h10" })
			});
		}
		/** Switch a column back to full cards. */
		function IconExpandRows(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Glyph, {
				...props,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
					x: "2.6",
					y: "2.6",
					width: "10.8",
					height: "4.4",
					rx: "1.2"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
					x: "2.6",
					y: "9",
					width: "10.8",
					height: "4.4",
					rx: "1.2"
				})]
			});
		}
		/** Filter by label: the tag filter's compact (icon-only) form. */
		function IconTag(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Glyph, {
				...props,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8.6 2.2H3.4a1.2 1.2 0 0 0-1.2 1.2v5.2l6 6 6.4-6.4z" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
					cx: "5.1",
					cy: "5.1",
					r: "0.9"
				})]
			});
		}
		/** Subtask visibility: a parent card with its children tucked underneath.
		*  Deliberately not a stack of full-width lines — that glyph is the column
		*  density switch, and two different controls must not share one metaphor. */
		function IconSubtasks(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, {
				...props,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M2.6 3.2h10.8M2.6 3.2v9.2M5.8 7.8h7.6M5.8 12.4h7.6" })
			});
		}
		/** The archive view: a lidded box. */
		function IconArchive(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Glyph, {
				...props,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
					x: "2.4",
					y: "2.6",
					width: "11.2",
					height: "3",
					rx: "0.8"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M3.6 5.6v6.2c0 .5.4.9.9.9h7c.5 0 .9-.4.9-.9V5.6M6.4 8.8h3.2" })]
			});
		}
		/** A scheduled run: the recurrence mark on a card. */
		function IconClock(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Glyph, {
				...props,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
					cx: "8",
					cy: "8",
					r: "5.4"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8 5.2V8l2 1.4" })]
			});
		}
		// src/client/schedule-presets.ts
		/** Common scheduled-run presets (cron → locale label). */
		let SCHEDULE_PRESETS = [
			{
				cron: "0 9 * * *",
				label: "detail.schedule.preset.daily9"
			},
			{
				cron: "0 * * * *",
				label: "detail.schedule.preset.hourly"
			},
			{
				cron: "*/10 * * * *",
				label: "detail.schedule.preset.tenMin"
			},
			{
				cron: "0 9 * * 1",
				label: "detail.schedule.preset.weeklyMon9"
			}
		], inventoryCache;
		function zoneInventory() {
			if (inventoryCache !== void 0) return inventoryCache;
			let inventory = [];
			try {
				inventory = typeof Intl.supportedValuesOf == "function" ? Intl.supportedValuesOf("timeZone") : [];
			} catch {
				inventory = [];
			}
			return inventoryCache = inventory.length > 0 ? inventory : ["UTC"], inventoryCache;
		}
		/**
		* Zones offered by the picker: the Host zone first (the default, and the entry
		* a rule with no stored zone follows), then the runtime's own inventory.
		*
		* The Host entry is always present, even before the Host snapshot reports a
		* zone: it is the entry that stores no zone, so dropping it would leave a rule
		* unable to express "follow the Host" and would let the control silently
		* display an unrelated zone.
		*
		* A stored zone the inventory does not list (a rule written on another machine
		* or under a different ICU build) is appended, so opening the editor can never
		* silently rewrite the rule's zone.
		* @param hostTimeZone - zone the Host reported for this deployment, when known.
		* @param storedTimeZone - zone the edited rule already stores, when any.
		* @returns the de-duplicated choice list.
		*/
		function zoneChoices(hostTimeZone, storedTimeZone) {
			let host = hostTimeZone !== void 0 && isValidTimeZone(hostTimeZone) ? hostTimeZone : void 0, choices = [], seen = /* @__PURE__ */ new Set();
			choices.push({
				id: "",
				label: host === void 0 ? t("detail.schedule.timeZoneHostUnknown") : t("detail.schedule.timeZoneHost", { timeZone: host })
			}), host !== void 0 && seen.add(host);
			for (let zone of zoneInventory()) !seen.has(zone) && isValidTimeZone(zone) && (seen.add(zone), choices.push({
				id: zone,
				label: zone
			}));
			return storedTimeZone !== void 0 && !seen.has(storedTimeZone) && isValidTimeZone(storedTimeZone) && choices.push({
				id: storedTimeZone,
				label: storedTimeZone
			}), choices;
		}
		/** Compact duration parts, largest unit first, with at most two units kept. */
		function durationParts(ms) {
			let total = Math.max(0, Math.floor(ms / 1e3)), days = Math.floor(total / 86400), hours = Math.floor(total % 86400 / 3600), minutes = Math.floor(total % 3600 / 60), seconds = total % 60, parts = [];
			return days > 0 && parts.push(t("detail.schedule.duration.days", { count: String(days) })), hours > 0 && parts.push(t("detail.schedule.duration.hours", { count: String(hours) })), minutes > 0 && parts.push(t("detail.schedule.duration.minutes", { count: String(minutes) })), parts.length < 2 && (seconds > 0 || parts.length === 0) && parts.push(t("detail.schedule.duration.seconds", { count: String(seconds) })), parts.slice(0, 2).join(" ");
		}
		/**
		* The relative half of a next-run label: how far away the instant is, or how
		* far past it the board is running. `now` is passed in rather than sampled so
		* callers can share one clock reading across a row, and tests stay
		* deterministic.
		* @param targetMs - the instant being described.
		* @param now - the reference instant.
		* @returns localized relative wording.
		*/
		function relativeTimeLabel(targetMs, now) {
			let delta = targetMs - now;
			return delta < 0 ? t("detail.schedule.nextRunOverdue", { duration: durationParts(-delta) }) : `${durationParts(delta)}`;
		}
		/** Zero-pad a calendar/clock field for a `datetime-local` value. */
		function pad(value) {
			return String(value).padStart(2, "0");
		}
		/**
		* The `datetime-local` input value for an instant, read in an explicit zone:
		* `YYYY-MM-DDTHH:mm`. Uses the shared engine's zone reader, so the editor
		* shows the same wall clock the Host schedules by.
		* @param epochMs - the instant to render.
		* @param timeZone - zone to read it in; absent uses the Host zone.
		* @returns the input value.
		*/
		function zonedInputValue(epochMs, timeZone) {
			let parts = partsInZone(usableZone(timeZone), epochMs);
			return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
		}
		/**
		* Parse a `datetime-local` input value back to an instant, read in an explicit
		* zone. Returns undefined when the text is not a whole calendar wall clock or
		* names one the zone skips (a spring-forward gap), so the editor can refuse an
		* unusable instant instead of silently moving it.
		* @param value - the input text.
		* @param timeZone - zone to interpret it in; absent uses the Host zone.
		* @returns the instant, or undefined when it is not a usable wall clock.
		*/
		function parseZonedInput(value, timeZone) {
			let match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
			if (match === null) return;
			let [year, month, day, hour, minute] = match.slice(1).map(Number);
			if (!(month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59)) return zonedEpoch(usableZone(timeZone), year, month, day, hour, minute);
		}
		/**
		* The default instant a new one-shot editor opens on: the next whole hour,
		* rendered in the zone the rule will be read in.
		* @param now - reference instant.
		* @param timeZone - zone the rule is read in.
		* @returns the input value for a near-future default.
		*/
		function defaultZonedInputValue(now, timeZone) {
			return zonedInputValue(Math.ceil(now / 36e5) * 36e5, timeZone);
		}
		/** The zone the input helpers resolve against: an explicit resolved zone, or the Host zone. */
		function usableZone(timeZone) {
			return timeZone !== void 0 && isValidTimeZone(timeZone) ? timeZone : resolveHostTimeZone();
		}
		/**
		* The editor's run-cap option for a stored cap: the two named presets, the
		* unlimited entry, or a custom value the editor shows in its own field.
		* @param maxRuns - the stored cap, when any.
		* @returns the select option value.
		*/
		function runCapOption(maxRuns) {
			return maxRuns === void 0 ? "unlimited" : maxRuns === 1 ? "1" : maxRuns === 2 ? "2" : "custom";
		}
		/** The locale key describing why a rule stopped or skipped an occurrence. */
		function stopReasonKey(reason) {
			return `detail.schedule.stop.${reason}`;
		}
		/**
		* The run-budget line: how many scheduled executions the Host opened and how
		* many remain. Derived from the counter and the cap rather than stored, so the
		* display cannot drift from the ledger.
		* @param rule - the schedule rule.
		* @returns localized wording.
		*/
		function budgetLabel(rule) {
			let budget = scheduleRunBudget(rule), done = String(rule.runCount);
			if (budget === void 0) return t("detail.schedule.runsUnlimited", { done });
			let remaining = Math.max(budget - rule.runCount, 0);
			return `${t("detail.schedule.runs", {
				done,
				total: String(budget)
			})} · ${t("detail.schedule.remaining", { count: String(remaining) })}`;
		}
		/** The line describing a rule that stopped itself, or undefined while it may still fire. */
		function endedLabel(rule) {
			if (rule.endedReason !== void 0) return t("detail.schedule.ended", { reason: t(stopReasonKey(rule.endedReason)) });
		}
		/** The line describing the last skipped occurrence, or undefined when none. */
		function skippedLabel(rule) {
			if (rule.skippedReason !== void 0) return t("detail.schedule.skipped", { reason: t(stopReasonKey(rule.skippedReason)) });
		}
		/**
		* The full next-run label: the absolute wall clock in the schedule's own zone,
		* plus the relative distance in parentheses. Showing both matters because a
		* rule's zone can differ from the reader's, so the wall clock alone is
		* ambiguous and the distance alone loses the actual moment.
		* @param targetMs - the instant being described.
		* @param timeZone - zone to render the absolute half in.
		* @param formatAbsolute - formatter for the absolute half (keeps Intl caching in the caller).
		* @param now - the reference instant.
		* @param translate - translate function, bound so this module stays dependency-light.
		* @returns the combined label.
		*/
		function nextRunLabel(targetMs, timeZone, formatAbsolute, now) {
			return `${formatAbsolute(targetMs, timeZone)} (${relativeTimeLabel(targetMs, now)})`;
		}
		/**
		* Keep a surface mounted until its exit transition has run.
		*
		* `open=false` starts the exit leg immediately (the surface paints
		* `data-state="closing"`) and unmounts it one exit duration later. Re-opening
		* during the exit leg cancels the unmount, so a fast toggle never leaves a
		* half-faded surface behind.
		* @param open - the owner's mount request.
		* @param exitMs - exit duration; defaults to {@link OVERLAY_EXIT_MS}.
		* @returns the mount decision and the phase to paint.
		*/
		function usePresence(open, exitMs = 140) {
			let [presence, setPresence] = (0, react.useState)(() => ({
				mounted: open,
				phase: open ? "open" : "closing"
			}));
			return (0, react.useEffect)(() => {
				if (open) {
					setPresence((current) => current.mounted && current.phase === "open" ? current : {
						mounted: !0,
						phase: "open"
					});
					return;
				}
				setPresence((current) => current.mounted ? {
					mounted: !0,
					phase: "closing"
				} : current);
				let timer = setTimeout(() => {
					setPresence({
						mounted: !1,
						phase: "closing"
					});
				}, exitMs);
				return () => {
					clearTimeout(timer);
				};
			}, [open, exitMs]), presence;
		}
		/** Tab-order selector of the elements a modal surface hands focus to. */
		let MODAL_STACK = [];
		/** The surface that currently owns the keyboard, if any. */
		function topMostDialog() {
			return MODAL_STACK[MODAL_STACK.length - 1];
		}
		/**
		* Bind a modal surface's keyboard and focus contract.
		*
		* Focus enters the dialog on mount (its first focusable control, or the dialog
		* itself) and returns to the control that opened it on unmount. Tab wraps
		* inside the dialog, and Escape asks the owner to close — but only while the
		* surface is on its enter leg, so a repeat press during the exit cannot queue
		* a second close.
		* @param onClose - the owner's close request.
		* @param phase - the surface's current motion phase.
		* @returns the ref to attach and the backdrop press handler.
		*/
		function useDialog(onClose, phase) {
			let nodeRef = (0, react.useRef)(null), openerRef = (0, react.useRef)(null), [attached, setAttached] = (0, react.useState)(!1), closeRef = (0, react.useRef)(onClose);
			closeRef.current = onClose;
			let [token] = (0, react.useState)(() => Symbol("board-dialog")), attach = (0, react.useCallback)((node) => {
				nodeRef.current = node, setAttached(node !== null);
			}, []);
			return (0, react.useEffect)(() => {
				if (!attached) return;
				let opener = document.activeElement;
				openerRef.current = opener instanceof HTMLElement ? opener : null;
				let node = nodeRef.current;
				node !== null && (opener instanceof HTMLElement && node.contains(opener) || (node.querySelector("[data-dsh-autofocus]") ?? node).focus());
			}, [attached]), (0, react.useEffect)(() => (MODAL_STACK.push(token), () => {
				let index = MODAL_STACK.indexOf(token);
				index >= 0 && MODAL_STACK.splice(index, 1);
				let restore = openerRef.current;
				restore !== null && restore.isConnected && restore.focus();
			}), [token]), (0, react.useEffect)(() => {
				let onKeyDown = (event) => {
					if (topMostDialog() !== token) return;
					if (event.key === "Escape") {
						if (phase === "closing") return;
						event.stopPropagation(), closeRef.current();
						return;
					}
					if (event.key !== "Tab") return;
					let node = nodeRef.current;
					if (node === null) return;
					let focusable = Array.from(node.querySelectorAll("a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex=\"-1\"])"));
					if (focusable.length === 0) return;
					let first = focusable[0], last = focusable[focusable.length - 1], active = document.activeElement;
					event.shiftKey ? (active === first || active === node) && (event.preventDefault(), last.focus()) : active === last && (event.preventDefault(), first.focus());
				};
				return document.addEventListener("keydown", onKeyDown, !0), () => {
					document.removeEventListener("keydown", onKeyDown, !0);
				};
			}, [phase, token]), {
				attach,
				onMouseDown: (0, react.useCallback)((event) => {
					event.target === event.currentTarget && closeRef.current();
				}, [])
			};
		}
		// src/client/board/TaskForm.tsx
		/**
		* Shared task-modal pieces: the overlay shell (backdrop, form, title, error,
		* footer) and the title/description/prompt field trio used by both the
		* NewTaskModal and the EditTaskModal. State stays in the owning modal; these
		* are controlled components.
		*/
		/** DOM id shared by the tag-name inputs and their datalist (one board at a time). */
		let TAG_NAME_LIST_ID = "dsh-task-board-tag-names";
		/** Modal overlay: closes on backdrop press, submits through the form. */
		function ModalShell({ ariaLabel, title, error, pending, submitLabel, onSubmit, onClose, secondaryAction, phase = "open", children }) {
			let dialog = useDialog(onClose, phase);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: board_module_default.modalBackdrop,
				"data-state": phase,
				onMouseDown: dialog.onMouseDown,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
					ref: dialog.attach,
					className: board_module_default.modal,
					role: "dialog",
					"aria-modal": "true",
					"aria-label": ariaLabel,
					tabIndex: -1,
					onSubmit: (event) => {
						event.preventDefault(), onSubmit();
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							className: board_module_default.modalTitle,
							children: title
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: board_module_default.modalBody,
							children
						}),
						error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: board_module_default.formError,
							children: error
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("footer", {
							className: board_module_default.modalFooter,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: board_module_default.ghostButton,
									onClick: onClose,
									children: t("new.cancel")
								}),
								secondaryAction !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: board_module_default.ghostButton,
									disabled: pending,
									onClick: secondaryAction.onSubmit,
									children: secondaryAction.label
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "submit",
									className: board_module_default.primaryButton,
									disabled: pending,
									children: submitLabel
								})
							]
						})
					]
				})
			});
		}
		/**
		* One collapsible region of a task form (create/edit dialog UX): the form
		* groups its configuration into a few regions instead of stacking every field
		* in one long column, so a normal-sized dialog needs no scrollbar. A collapsed
		* region keeps a one-line summary of the values it holds, so nothing is hidden
		* without a trace; a region holding a blocking error is forced open by its
		* owner (forceOpen) rather than reporting the error out of sight.
		*
		* The body is the panel fold's body under another name: it enters and leaves on
		* the same animation pair, and `usePresence` keeps it mounted through the exit
		* leg so collapsing never snaps.
		*/
		function CollapsibleSection({ title, summary, defaultOpen = !1, forceOpen = !1, children }) {
			let [open, setOpen] = (0, react.useState)(defaultOpen), panelId = (0, react.useId)(), expanded = forceOpen || open, presence = usePresence(expanded), fullLine = summary ?? "";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: board_module_default.formSection,
				"data-dsh-part": "form-section",
				"data-open": expanded ? "true" : void 0,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: board_module_default.formSectionHeader,
					"aria-expanded": expanded,
					"aria-controls": panelId,
					title: fullLine === "" ? void 0 : fullLine,
					onClick: () => {
						setOpen((value) => !value);
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.formSectionChevron,
							"aria-hidden": "true"
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.formSectionTitle,
							children: title
						}),
						!expanded && summary !== void 0 && summary !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.formSectionSummary,
							children: summary
						})
					]
				}), presence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: board_module_default.formSectionBody,
					id: panelId,
					"data-state": presence.phase,
					children
				})]
			});
		}
		/** Title + description + prompt fields shared by the new and edit task forms. */
		function TaskContentFields({ title, description, prompt, onTitleChange, onDescriptionChange, onPromptChange }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
					className: board_module_default.field,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.fieldLabel,
						children: t("new.title")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						className: board_module_default.input,
						value: title,
						autoFocus: !0,
						placeholder: t("new.titlePlaceholder"),
						onChange: (event) => onTitleChange(event.target.value)
					})]
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
					className: board_module_default.field,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.fieldLabel,
						children: t("new.description")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
						className: board_module_default.input,
						rows: 2,
						value: description,
						placeholder: t("new.descriptionPlaceholder"),
						onChange: (event) => onDescriptionChange(event.target.value)
					})]
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
					className: board_module_default.field,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.fieldLabel,
						children: t("new.prompt")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
						className: board_module_default.input,
						rows: 4,
						value: prompt,
						placeholder: t("new.promptPlaceholder"),
						onChange: (event) => onPromptChange(event.target.value)
					})]
				})
			] });
		}
		/**
		* Task labels (issue #1521): one row per label holding the badge name and an
		* optional execution hint. The name inputs offer the labels already used on the
		* board through a datalist, and picking one adopts its hint when the row has
		* none — so a business line is defined once and reused by every later task.
		*/
		function TaskTagFields({ tags, knownTags, onChange }) {
			let update = (index, patch) => {
				onChange(tags.map((tag, position) => position === index ? {
					...tag,
					...patch
				} : tag));
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: board_module_default.field,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.fieldLabel,
						children: t("new.tags")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.fieldHint,
						children: t("new.tagsHint")
					}),
					tags.map((tag, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: board_module_default.tagRow,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								className: board_module_default.input,
								list: TAG_NAME_LIST_ID,
								value: tag.name,
								maxLength: 32,
								placeholder: t("new.tagNamePlaceholder"),
								"aria-label": t("new.tagName"),
								onChange: (event) => {
									let name = event.target.value, known = knownTags.find((candidate) => candidate.name === name), adoptsHint = known?.promptPrefix !== void 0 && (tag.promptPrefix ?? "").trim() === "";
									update(index, adoptsHint ? {
										name,
										promptPrefix: known.promptPrefix
									} : { name });
								}
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								className: board_module_default.input,
								value: tag.promptPrefix ?? "",
								maxLength: 200,
								placeholder: t("new.tagPromptPlaceholder"),
								"aria-label": t("new.tagPrompt"),
								onChange: (event) => {
									update(index, { promptPrefix: event.target.value });
								}
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: board_module_default.iconButton,
								"aria-label": t("new.tagRemove", { name: tag.name }),
								onClick: () => {
									onChange(tags.filter((_, position) => position !== index));
								},
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconClose, { size: 14 })
							})
						]
					}, index)),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("datalist", {
						id: TAG_NAME_LIST_ID,
						children: knownTags.map((tag) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", { value: tag.name }, tag.name))
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: board_module_default.ghostButton + " " + board_module_default.tagAddButton,
						disabled: tags.length >= 8,
						onClick: () => {
							onChange([...tags, { name: "" }]);
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconPlus, { size: 14 }), t("new.tagAdd")]
					})
				]
			});
		}
		/**
		* Clean a tag list via normalizeTags: trim, drop blanks and duplicates, cap
		* lengths and count, so the wire always carries a valid tag list.
		*/
		function cleanTags(tags) {
			return normalizeTags(tags) ?? [];
		}
		// src/core/degraded-reason.ts
		/**
		* The one degraded record naming `plugin`, or undefined when that row is not
		* degraded (or the payload does not come from the shell's own shape). A
		* plugin may appear once: the shell keys the ledger by package name and
		* refreshes the record on every new failure.
		* @param body - parsed JSON body of the health route.
		* @param plugin - the real plugin package name to look for.
		* @returns the degraded row, or undefined when the ledger does not name it.
		*/
		function degradedRowOf(body, plugin) {
			if (typeof body != "object" || !body) return;
			let ledger = body;
			if (ledger.ok === !0 && Array.isArray(ledger.degraded)) for (let entry of ledger.degraded) {
				if (typeof entry != "object" || !entry) continue;
				let record = entry;
				if (record.plugin !== plugin) continue;
				let stage = record.stage === "import" || record.stage === "shape" || record.stage === "start" ? record.stage : void 0;
				if (stage !== void 0) return {
					plugin,
					stage,
					reason: typeof record.reason == "string" ? record.reason : ""
				};
			}
		}
		/** The ledger owner pid a task-board lock reason names, when it names one. */
		let OWNED_BY_PROCESS_RE = /already owned by process\s+(\d+)/;
		/**
		* Extract the pid of the LIVE process a ledger-lock failure blames, when the
		* reason identifies one. The task board's lock refusal is the one degraded
		* reason that carries an owner the user can act on, so the panel renders the
		* pid in its own sentence and adds the guidance that actually applies.
		* @param reason - the shell's one-line failure reason.
		* @returns the confirmed owner pid, or undefined when the reason names none or
		*   warns that the PID may have been reused (its own text owns the recovery).
		*/
		function ledgerOwnerPid(reason) {
			if (reason.includes("reused after a crash")) return;
			let match = OWNED_BY_PROCESS_RE.exec(reason);
			if (match === null) return;
			let pid = Number(match[1]);
			return Number.isSafeInteger(pid) && pid > 0 ? pid : void 0;
		}
		/** Whether a decoded reply carries the three draft strings the form accepts. */
		function isTaskParseDraft(value) {
			if (typeof value != "object" || !value) return !1;
			let record = value;
			return typeof record.title == "string" && typeof record.description == "string" && typeof record.prompt == "string";
		}
		// src/client/host-api.ts
		/**
		* Client-side base for the board's routes: DOCUMENT-RELATIVE (issue #1707).
		*
		* The host registers `TASK_BOARD_API_PREFIX` root-absolute; the page is served
		* with `<base href="./">`, so the browser half must drop the leading slash or
		* a sub-path deployment escapes its entry directory. Derived from the shared
		* constant so host and client cannot drift.
		*/
		let CLIENT_API_PREFIX = "api/task-board", TASK_CENTER_API_PREFIX = "plugins/dsh-task-center", IMPORT_MARKER = "dsh.taskBoard.v2.hostImported", SOURCE_KEY = "dsh.taskBoard.v2.sourceId", IMPORT_REQUEST_KEY = "dsh.taskBoard.v2.importRequestId", REQUEST_TIMEOUT_MS = 15e3;
		/** Transport failure carrying a stable class next to its user-facing message. */
		var HostApiError = class extends Error {
			failure;
			status;
			constructor(failure, message, status) {
				super(message), this.failure = failure, this.status = status, this.name = "HostApiError";
			}
		};
		/**
		* The failure text for a row this browser knows failed during start.
		*
		* A ledger lock is the one class with an owner the user can act on, so its
		* reason is unpacked into the pid plus what to do about it; every other
		* degraded row is reported with the shell's own reason verbatim. The raw
		* reason rides along either way, because it is the only text that names the
		* lock file or the recovery step when the pid is not the whole story.
		* @param reason - the shell's one-line failure reason (never empty).
		*/
		function degradedFailureMessage(reason) {
			let pid = ledgerOwnerPid(reason);
			return pid === void 0 ? {
				failure: "degraded",
				message: t("board.hostError.degraded", { detail: reason })
			} : {
				failure: "ledger-locked",
				message: t("board.hostError.ledgerLocked", {
					pid: String(pid),
					detail: reason
				})
			};
		}
		/**
		* The degraded record the family shell holds for THIS board, or undefined when
		* the row is healthy, the shell is absent, or the answer is unusable. The
		* lookup is best-effort by contract: any uncertainty keeps the caller's own
		* failure text instead of replacing it with a weaker one.
		* @param fetchImpl - fetch implementation (injected for tests).
		* @returns the ledger's reason for this row, or undefined when it names none.
		*/
		async function fetchDegradedReason(fetchImpl) {
			let controller = new AbortController(), timer = globalThis.setTimeout(() => {
				controller.abort();
			}, 2e3);
			try {
				let response = await fetchImpl("api/dsh-web-all/degraded", {
					signal: controller.signal,
					headers: { accept: "application/json" },
					cache: "no-store"
				});
				return response.ok ? degradedRowOf(await response.json(), "@linxin666/dsh-client-ui-task-board")?.reason : void 0;
			} catch {
				return;
			} finally {
				globalThis.clearTimeout(timer);
			}
		}
		/**
		* Name the real reason this board's routes are missing (issue #1730).
		*
		* The core webserver answers an unmounted route with a bare 404, which cannot
		* distinguish "this deployment never loaded the plugin" from "this row
		* degraded during start" — a second DSH process holding `ledger-v2.lock` is
		* the case that matters, because the panel's advice ("restart the service")
		* is then false: the lock belongs to the other process, and restarting cannot
		* win it. The family health route knows the difference, so the 404 is
		* disambiguated there before anything is shown.
		* @param fallback - copy for the plain "routes are not there" failure, which
		*   is route-specific (the board's state route and the AI-parse route phrase
		*   their own absence); it is also what is shown when the ledger names nothing.
		* @param fetchImpl - fetch implementation (injected for tests).
		* @returns the HostApiError to throw for a missing board route.
		*/
		async function missingRouteFailure(fallback = t("board.hostError.notMounted"), fetchImpl = fetch) {
			let absent = () => new HostApiError("not-mounted", fallback, 404), reason = await fetchDegradedReason(fetchImpl);
			if (reason === void 0 || reason === "") return absent();
			let described = degradedFailureMessage(reason);
			return new HostApiError(described.failure, described.message, 404);
		}
		function uuid() {
			return globalThis.crypto?.randomUUID?.() ?? `browser-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
		}
		/**
		* Read one Host response without ever handing a non-JSON body to JSON.parse:
		* the core webserver answers an unmounted `/api/*` path with the plain text
		* "not found", which used to surface as a JavaScript parse error in the panel.
		*/
		async function readJson(response) {
			let text = await response.text(), parsed, readable = !1;
			if (text.trim() !== "") try {
				parsed = JSON.parse(text), readable = !0;
			} catch {
				readable = !1;
			}
			let hostError = readable && typeof parsed == "object" && parsed && typeof parsed.error == "string" ? parsed.error : void 0;
			if (response.ok) {
				if (!readable) throw new HostApiError("unexpected", t("board.hostError.unexpected", { status: String(response.status) }), response.status);
				return parsed;
			}
			throw hostError === void 0 ? response.status === 404 ? await missingRouteFailure() : response.status === 403 ? new HostApiError("forbidden", t("board.hostError.forbidden"), 403) : response.status === 401 ? new HostApiError("unauthorized", t("board.hostError.unauthorized"), 401) : new HostApiError("unexpected", t("board.hostError.unexpected", { status: String(response.status) }), response.status) : hostError === "forbidden" ? new HostApiError("forbidden", t("board.hostError.forbidden"), response.status) : response.status === 503 || /lock/i.test(hostError) ? new HostApiError("locked", t("board.hostError.locked", { detail: hostError }), response.status) : new HostApiError("rejected", hostError, response.status);
		}
		/**
		* The URL of one stored image. The board serves it only for an id a card of
		* this board references, so the URL is useless on its own.
		* @param attachmentId - the stored object's identifier.
		* @returns the document-relative URL of the image.
		*/
		function attachmentImageUrl(attachmentId) {
			return `${CLIENT_API_PREFIX}/attachments/image?id=${encodeURIComponent(attachmentId)}`;
		}
		var HttpTaskBoardHostTransport = class {
			etag;
			currentEtag() {
				return this.etag;
			}
			acceptDelta(etag) {
				this.etag = etag;
			}
			storage;
			constructor(storage = globalThis.localStorage) {
				this.storage = storage;
			}
			async bootstrap(legacy) {
				this.etag = void 0;
				let initial = await this.state();
				if (initial === HOST_NOT_MODIFIED) throw new HostApiError("unexpected", "Unexpected conditional bootstrap response");
				let ledgerId = initial.scheduler.ledgerId;
				if (legacy.length > 0 && ledgerId !== void 0 && this.storage?.getItem(IMPORT_MARKER) !== ledgerId) {
					let sourceId = this.storage?.getItem(SOURCE_KEY);
					(sourceId == null || sourceId === "") && (sourceId = uuid(), this.storage?.setItem(SOURCE_KEY, sourceId));
					let requestId = this.storage?.getItem(IMPORT_REQUEST_KEY);
					(requestId == null || requestId === "") && (requestId = uuid(), this.storage?.setItem(IMPORT_REQUEST_KEY, requestId));
					let snapshot = await this.post(requestId, {
						kind: "import",
						sourceId,
						tasks: [...legacy]
					});
					return this.storage?.setItem(IMPORT_MARKER, snapshot.scheduler.ledgerId ?? ledgerId), snapshot;
				}
				return initial;
			}
			async state() {
				let controller = new AbortController(), timeout = globalThis.setTimeout(() => {
					controller.abort();
				}, REQUEST_TIMEOUT_MS);
				try {
					let response = await fetch(`${CLIENT_API_PREFIX}/state`, {
						cache: "no-store",
						signal: controller.signal,
						...this.etag === void 0 ? {} : { headers: { "if-none-match": this.etag } }
					});
					if (response.status === 304) {
						if (this.etag === void 0) throw new HostApiError("unexpected", "Unexpected conditional response without a cached document");
						return HOST_NOT_MODIFIED;
					}
					let snapshot = await readJson(response);
					return this.etag = response.headers.get("etag") || void 0, snapshot;
				} catch (error) {
					throw error instanceof HostApiError ? error : controller.signal.aborted ? new HostApiError("timeout", t("board.hostError.timeout", { seconds: "15" })) : new HostApiError("unreachable", t("board.hostError.unreachable"));
				} finally {
					globalThis.clearTimeout(timeout);
				}
			}
			async delta(since) {
				return await this.request(`${TASK_CENTER_API_PREFIX}/board-delta?since=${encodeURIComponent(String(since))}`, { cache: "no-store" });
			}
			async action(action, initiator) {
				return await this.post(uuid(), action, initiator);
			}
			async post(requestId, action, initiator) {
				let envelope = {
					requestId,
					action,
					...initiator === void 0 || initiator === "" ? {} : { initiator }
				};
				return await this.request(`${CLIENT_API_PREFIX}/action`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(envelope)
				});
			}
			async request(url, init) {
				let controller = new AbortController(), timeout = globalThis.setTimeout(() => {
					controller.abort();
				}, REQUEST_TIMEOUT_MS);
				try {
					return await readJson(await fetch(url, {
						...init,
						signal: controller.signal
					}));
				} catch (error) {
					throw error instanceof HostApiError ? error : controller.signal.aborted ? new HostApiError("timeout", t("board.hostError.timeout", { seconds: "15" })) : new HostApiError("unreachable", t("board.hostError.unreachable"));
				} finally {
					globalThis.clearTimeout(timeout);
				}
			}
			/**
			* Ask the Host to turn pasted text into task fields. The route answers a
			* typed failure (no model, timeout, unparseable reply) already phrased for
			* the form, so the UI never renders a raw status code (issue #1540).
			*/
			async parseDraft(request, signal) {
				let response;
				try {
					response = await fetch(`${CLIENT_API_PREFIX}/parse`, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(request),
						...signal === void 0 ? {} : { signal }
					});
				} catch {
					throw new HostApiError("unreachable", t("board.hostError.unreachable"));
				}
				let text = await response.text(), parsed, readable = !1;
				if (text.trim() !== "") try {
					parsed = JSON.parse(text), readable = !0;
				} catch {
					readable = !1;
				}
				let record = readable && typeof parsed == "object" && parsed ? parsed : void 0;
				if (response.ok) {
					if (record !== void 0 && isTaskParseDraft(record.draft)) return record.draft;
					throw new HostApiError("unexpected", t("new.aiParseFailed", { error: t("board.hostError.unexpected", { status: String(response.status) }) }), response.status);
				}
				if (response.status === 404) throw await missingRouteFailure(t("new.aiParseUnavailable"));
				if (response.status === 403) throw new HostApiError("forbidden", t("board.hostError.forbidden"), 403);
				if (response.status === 401) throw new HostApiError("unauthorized", t("board.hostError.unauthorized"), 401);
				let code = typeof record?.code == "string" ? record.code : void 0;
				throw code === "no-model" ? new HostApiError("rejected", t("new.aiParseNoModel"), response.status) : code === "timeout" ? new HostApiError("timeout", t("new.aiParseTimeout", { seconds: "45" }), response.status) : new HostApiError("rejected", t("new.aiParseFailed", { error: typeof record?.error == "string" && record.error !== "" ? record.error : String(response.status) }), response.status);
			}
			/**
			* Upload one attachment into the Host's attachment storage.
			*
			* The bytes travel as the raw request body: the Host measures the ACTUAL
			* stream, publishes the object and answers with the host-computed metadata
			* (size, type and digest) that the card will record.
			* @param file - the picked file.
			* @param kind - whether the file is stored as an image or verbatim.
			* @returns the metadata the Host computed for the stored object.
			*/
			async uploadAttachment(file, kind) {
				let controller = new AbortController(), timer = globalThis.setTimeout(() => {
					controller.abort();
				}, 12e4);
				try {
					let query = new URLSearchParams({
						kind,
						name: file.name,
						mediaType: file.type
					}), response = await fetch(`${CLIENT_API_PREFIX}/attachments/upload?${query.toString()}`, {
						method: "POST",
						headers: { "content-type": "application/octet-stream" },
						body: file,
						signal: controller.signal
					}), text = await response.text(), parsed;
					try {
						parsed = JSON.parse(text);
					} catch {
						parsed = void 0;
					}
					let record = parsed;
					if (response.ok) {
						if (record !== void 0 && isTaskAttachment(record.attachment)) return record.attachment;
						throw new HostApiError("unexpected", t("board.hostError.unexpected", { status: String(response.status) }), response.status);
					}
					throw new HostApiError("rejected", typeof record?.error == "string" && record.error !== "" ? record.error : String(response.status), response.status);
				} catch (error) {
					throw error instanceof HostApiError ? error : controller.signal.aborted ? new HostApiError("timeout", t("board.hostError.timeout", { seconds: "120" })) : new HostApiError("unreachable", t("board.hostError.unreachable"));
				} finally {
					globalThis.clearTimeout(timer);
				}
			}
			subscribe(listener) {
				let events = new EventSource(`${TASK_CENTER_API_PREFIX}/board-events`), lastStreamErrorNotify = 0;
				events.onmessage = (message) => {
					try {
						let parsed = JSON.parse(message.data);
						if (typeof parsed != "object" || !parsed || typeof parsed.revision != "number") throw Error("invalid event frame");
						listener(parsed);
					} catch {
						listener();
					}
				}, events.onopen = () => {}, events.onerror = () => {
					let now = Date.now();
					now - lastStreamErrorNotify < 15e3 || (lastStreamErrorNotify = now, listener());
				};
				let onVisible = () => {
					document.visibilityState === "visible" && listener();
				};
				return document.addEventListener("visibilitychange", onVisible), () => {
					document.removeEventListener("visibilitychange", onVisible), events.close();
				};
			}
		};
		// src/client/board/AttachmentField.tsx
		/**
		* The attachment field of the create and edit forms.
		*
		* A file the user picks is STAGED locally first: the form shows a preview,
		* the name and the size, and nothing leaves the browser until the card is
		* saved. The upload therefore happens on save, not on selection — a card the
		* user abandons never leaves a stored object behind.
		*
		* Three input modes are supported: drag and drop, paste, and the file picker.
		* All three end in the same staged list.
		*/
		/** The board's own limits, used when the deployment publishes none. */
		let DEFAULT_ATTACHMENT_LIMITS = {
			maxAttachments: 8,
			maxBytes: TASK_ATTACHMENT_MAX_BYTES,
			maxTotalBytes: TASK_ATTACHMENT_TOTAL_MAX_BYTES,
			maxImages: 8,
			maxImageBytes: TASK_ATTACHMENT_MAX_BYTES,
			maxMessageImageBytes: TASK_ATTACHMENT_TOTAL_MAX_BYTES
		};
		/** A human-readable byte size. */
		function formatAttachmentBytes(bytes) {
			return bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1048576).toFixed(1)} MiB`;
		}
		/**
		* Whether a picked file is uploaded as an image.
		*
		* Only the raster types the official image path accepts are images; every
		* other file is stored verbatim.
		*/
		function attachmentKindOf(file) {
			let type = file.type.toLowerCase();
			return TASK_ATTACHMENT_IMAGE_MEDIA_TYPES.includes(type) ? "image" : "file";
		}
		/** The byte total of a selection: the stored attachments plus the staged files. */
		function totalBytesOf(selection) {
			return selection.persisted.reduce((sum, attachment) => sum + attachment.bytes, 0) + selection.staged.reduce((sum, staged) => sum + staged.bytes, 0);
		}
		/** The byte total of the IMAGES of a selection. */
		function imageBytesOf(selection) {
			return selection.persisted.filter((attachment) => attachment.kind === "image").reduce((sum, attachment) => sum + attachment.bytes, 0) + selection.staged.filter((staged) => staged.kind === "image").reduce((sum, staged) => sum + staged.bytes, 0);
		}
		/** The number of IMAGES of a selection. */
		function imageCountOf(selection) {
			return selection.persisted.filter((attachment) => attachment.kind === "image").length + selection.staged.filter((staged) => staged.kind === "image").length;
		}
		/**
		* The staged files the form already holds.
		*
		* The identity is the File OBJECT, never its metadata: two different files can
		* share a name, a size, a type and a modification time, and inferring byte
		* identity from those four would silently discard one of them. The form
		* therefore stages every distinct File it is handed.
		*
		* The content identity that actually matters — the storage identifier the Host
		* answers with — is applied AFTER the upload, where it is authoritative
		* (see the core dedupe). The only case the form skips is the very same File
		* object handed over twice, which is the same row twice.
		*/
		function stagedFileSet(staged) {
			return new Set(staged.map((entry) => entry.file));
		}
		/**
		* The attachment field of a card form.
		*
		* The component owns the local staging only: the selection it reports is what
		* the card will carry, and the parent uploads the staged files on save.
		*/
		function AttachmentField({ selection, onChange, limits, disabled = !1, onError }) {
			let effective = limits ?? DEFAULT_ATTACHMENT_LIMITS, inputRef = (0, react.useRef)(null), objectUrls = (0, react.useRef)([]), counter = (0, react.useRef)(0), [dragging, setDragging] = (0, react.useState)(!1);
			(0, react.useEffect)(() => () => {
				for (let url of objectUrls.current) URL.revokeObjectURL(url);
				objectUrls.current = [];
			}, []);
			let addFiles = (files) => {
				if (disabled || files.length === 0) return;
				let staged = [...selection.staged], seen = stagedFileSet(staged), total = totalBytesOf(selection), imageBytes = imageBytesOf(selection), imageCount = imageCountOf(selection), added = 0;
				for (let file of files) {
					if (seen.has(file)) continue;
					if (selection.persisted.length + staged.length >= effective.maxAttachments) {
						onError?.(t("new.attachments.limitCount", { count: String(effective.maxAttachments) }));
						break;
					}
					let kind = attachmentKindOf(file), limit = kind === "image" ? Math.min(effective.maxBytes, effective.maxImageBytes ?? effective.maxBytes) : effective.maxBytes;
					if (file.size > limit) {
						onError?.(t("new.attachments.limitSize", {
							name: file.name,
							size: formatAttachmentBytes(limit)
						}));
						continue;
					}
					if (total + file.size > effective.maxTotalBytes) {
						onError?.(t("new.attachments.limitTotal", { size: formatAttachmentBytes(effective.maxTotalBytes) }));
						break;
					}
					if (kind === "image") {
						if (imageCount + 1 > effective.maxImages) {
							onError?.(t("new.attachments.limitImages", { count: String(effective.maxImages) }));
							break;
						}
						if (imageBytes + file.size > effective.maxMessageImageBytes) {
							onError?.(t("new.attachments.limitImageBytes", { size: formatAttachmentBytes(effective.maxMessageImageBytes) }));
							break;
						}
					}
					let previewUrl = kind === "image" && typeof URL.createObjectURL == "function" ? URL.createObjectURL(file) : void 0;
					previewUrl !== void 0 && objectUrls.current.push(previewUrl), counter.current += 1, seen.add(file), staged.push({
						id: `staged-${counter.current}`,
						file,
						kind,
						name: file.name,
						bytes: file.size,
						mediaType: file.type,
						...previewUrl === void 0 ? {} : { previewUrl }
					}), total += file.size, kind === "image" && (imageBytes += file.size, imageCount += 1), added += 1;
				}
				added > 0 && onChange({
					...selection,
					staged
				});
			}, removeStaged = (id) => {
				let target = selection.staged.find((staged) => staged.id === id);
				target?.previewUrl !== void 0 && (URL.revokeObjectURL(target.previewUrl), objectUrls.current = objectUrls.current.filter((url) => url !== target.previewUrl)), onChange({
					...selection,
					staged: selection.staged.filter((staged) => staged.id !== id)
				});
			}, removePersisted = (attachmentId) => {
				onChange({
					...selection,
					persisted: selection.persisted.filter((attachment) => attachment.attachmentId !== attachmentId)
				});
			}, rows = [...selection.persisted.map((attachment) => ({
				key: attachment.attachmentId,
				attachment
			})), ...selection.staged.map((staged) => ({
				key: staged.id,
				staged
			}))];
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: board_module_default.field,
				"data-dsh-part": "form-section",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.fieldLabel,
						children: t("new.attachments")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.fieldHint,
						children: t("new.attachmentsHint")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: board_module_default.attachmentDrop,
						"data-state": dragging && !disabled ? "active" : void 0,
						"data-disabled": disabled ? "true" : void 0,
						tabIndex: disabled ? -1 : 0,
						"aria-disabled": disabled ? !0 : void 0,
						"aria-label": t("new.attachments.drop"),
						onKeyDown: (event) => {
							disabled || event.target === event.currentTarget && (event.key === "Enter" || event.key === " ") && (event.preventDefault(), inputRef.current?.click());
						},
						onDragOver: (event) => {
							event.preventDefault(), disabled || setDragging(!0);
						},
						onDragLeave: () => {
							disabled || setDragging(!1);
						},
						onDrop: (event) => {
							event.preventDefault(), setDragging(!1), addFiles(Array.from(event.dataTransfer?.files ?? []));
						},
						onPaste: (event) => {
							let files = Array.from(event.clipboardData?.files ?? []);
							files.length !== 0 && (event.preventDefault(), addFiles(files));
						},
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: board_module_default.attachmentDropHint,
								children: t("new.attachments.drop")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								ref: inputRef,
								type: "file",
								multiple: !0,
								hidden: !0,
								disabled,
								onChange: (event) => {
									addFiles(Array.from(event.target.files ?? [])), event.target.value = "";
								}
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: board_module_default.ghostButton,
								disabled,
								onClick: () => {
									disabled || inputRef.current?.click();
								},
								children: t("new.attachments.pick")
							})
						]
					}),
					rows.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
						className: board_module_default.attachmentList,
						children: rows.map((row) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
							className: board_module_default.attachmentRow,
							children: [
								row.attachment !== void 0 && row.attachment.kind === "image" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("img", {
									className: board_module_default.attachmentThumb,
									src: attachmentImageUrl(row.attachment.attachmentId),
									alt: row.attachment.name
								}) : null,
								row.staged !== void 0 && row.staged.kind === "image" && row.staged.previewUrl !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("img", {
									className: board_module_default.attachmentThumb,
									src: row.staged.previewUrl,
									alt: row.staged.name
								}) : null,
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: board_module_default.attachmentName,
									children: [row.attachment?.name ?? row.staged?.name, /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										className: board_module_default.attachmentMeta,
										children: [
											" ",
											formatAttachmentBytes(row.attachment?.bytes ?? row.staged?.bytes ?? 0),
											row.staged?.pending === !0 ? ` · ${t("new.attachments.uploading")}` : "",
											row.staged?.error === void 0 ? "" : ` · ${row.staged.error}`
										]
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: board_module_default.iconButton,
									disabled,
									"aria-label": t("new.attachments.remove", { name: row.attachment?.name ?? row.staged?.name ?? "" }),
									onClick: () => {
										row.attachment === void 0 ? row.staged !== void 0 && removeStaged(row.staged.id) : removePersisted(row.attachment.attachmentId);
									},
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconClose, { size: 14 })
								})
							]
						}, row.key))
					})
				]
			});
		}
		// src/client/seats.tsx
		/**
		* The board's child seats, threaded from the slot registration that declares
		* them down to the components that consume them.
		*
		* The framework hands the declaring component a `renderSlot` binding; the board
		* wraps that binding in a React context so a provider's contribution can render
		* deep inside TaskDetail, the card, or the settings card without those
		* components knowing which providers exist.
		*
		* @module dsh-task-board/client/seats
		*/
		/** Nothing registered: every seat renders empty. */
		let EMPTY_TASK_BOARD_SEATS = {
			detailSection: () => null,
			settingsSection: () => null,
			cardDecoration: () => null
		};
		/** Adapt one framework renderSlot binding to the board's seat interface. */
		function seatsFromRenderSlot(renderSlot) {
			return renderSlot === void 0 ? EMPTY_TASK_BOARD_SEATS : {
				detailSection: (props) => renderSlot("task-board.detail.section", props),
				settingsSection: (props) => renderSlot("task-board.settings.section", props),
				cardDecoration: (props) => renderSlot("task-board.card.decoration", props)
			};
		}
		let TaskBoardSeatsContext = (0, react.createContext)(EMPTY_TASK_BOARD_SEATS), TaskBoardSeatsProvider = TaskBoardSeatsContext.Provider;
		/** Read the current seat set (empty when no board registration is above). */
		function useTaskBoardSeats() {
			return (0, react.useContext)(TaskBoardSeatsContext);
		}
		// src/client/board/card-view.ts
		/**
		* Card view model: the pure derivations a task card renders from its record.
		*
		* Everything here is a function of the task record (plus the clock and the
		* Host time zone for the recency groups), so the card stays a thin renderer and
		* every rule is unit-testable without mounting React. Nothing here writes the
		* record: the type prefix, the tone and the time label are presentation only.
		*
		* @module @linxin666/dsh-client-ui-task-board/client/board/card-view
		*/
		/** `[Bug]:` / `[Issue]` / a bracketed CJK word, at most 24 characters, optional colon. */
		let KIND_PREFIX = /^\[([^[\]\n]{1,24})\]\s*[:\uFF1A]?\s*/;
		/**
		* Split an issue-form style type prefix off a title. The prefix becomes a
		* badge, so the clamped title lines carry the text the reader scans for. A
		* title that is only a prefix keeps its full text.
		* @param summary - the plain-text title.
		* @returns the prefix (when present) and the remaining title text.
		*/
		function splitTitleKind(summary) {
			let match = KIND_PREFIX.exec(summary);
			if (match === null) return { text: summary };
			let kind = (match[1] ?? "").trim(), text = summary.slice(match[0].length).trim();
			return kind === "" || text === "" ? { text: summary } : {
				kind,
				text
			};
		}
		/**
		* Derive the card's execution outcome.
		* @param task - the task record.
		* @param archived - whether the card renders in the archive view.
		*/
		function cardOutcome(task, archived) {
			let latest = task.executions[task.executions.length - 1];
			if (latest === void 0) return { declared: !1 };
			if (hasOpenExecution(task)) return archived ? {
				latest,
				declared: !1
			} : {
				tone: "running",
				latest,
				declared: !1
			};
			let result = latest.result;
			return archived || result === void 0 ? {
				latest,
				declared: !1
			} : {
				tone: result,
				latest,
				declared: task.status === "done" && result !== "succeeded" || task.status === "failed" && result === "succeeded"
			};
		}
		/** Locale key of the latest settled result shown before the run count. */
		let RESULT_KEY = {
			succeeded: "card.result.succeeded",
			failed: "card.result.failed",
			cancelled: "card.result.cancelled"
		};
		/**
		* Pick the time that tells cards in the same column apart. `updatedAt` moves
		* on every provider sync, so a column of synced cards would all read
		* "updated 4m"; each column instead shows the instant its cards differ by:
		* planning columns the creation time, an executing card its start, settled
		* columns the latest run's settlement, the archive the archive time.
		* @param task - the task record.
		* @param archived - whether the card renders in the archive view.
		*/
		function cardTimeline(task, archived) {
			if (archived && task.archivedAt !== void 0) return {
				key: "card.time.archived",
				at: task.archivedAt
			};
			let open = task.executions.find((execution) => execution.endedAt === void 0);
			if (open !== void 0) return {
				key: "card.time.started",
				at: open.startedAt
			};
			if (task.status === "done" || task.status === "failed") {
				let latest = task.executions[task.executions.length - 1];
				return latest?.endedAt === void 0 ? {
					key: "card.time.updated",
					at: task.updatedAt
				} : {
					key: "card.time.settled",
					at: latest.endedAt
				};
			}
			return task.status === "backlog" || task.status === "todo" ? {
				key: "card.time.created",
				at: task.createdAt
			} : {
				key: "card.time.updated",
				at: task.updatedAt
			};
		}
		/** Group order, newest first. */
		let RECENCY_GROUPS = [
			"today",
			"week",
			"earlier"
		], RECENCY_KEY = {
			today: "board.group.today",
			week: "board.group.week",
			earlier: "board.group.earlier"
		}, DAY_FORMATS = /* @__PURE__ */ new Map();
		/** Calendar day of an instant in a time zone (the browser zone when absent). */
		function dayKey(ms, timeZone) {
			let key = timeZone ?? "", format = DAY_FORMATS.get(key);
			if (format === void 0) {
				try {
					format = new Intl.DateTimeFormat("en-CA", {
						year: "numeric",
						month: "2-digit",
						day: "2-digit",
						...timeZone === void 0 ? {} : { timeZone }
					});
				} catch {
					format = new Intl.DateTimeFormat("en-CA", {
						year: "numeric",
						month: "2-digit",
						day: "2-digit"
					});
				}
				DAY_FORMATS.set(key, format);
			}
			return format.format(new Date(ms));
		}
		/**
		* Bucket an instant: the same Host calendar day as now, the last seven days, or
		* earlier.
		* @param at - the instant to bucket.
		* @param now - the current instant.
		* @param timeZone - Host IANA zone the calendar day is read in.
		*/
		function recencyGroup(at, now, timeZone) {
			return dayKey(at, timeZone) === dayKey(now, timeZone) ? "today" : now - at < 6048e5 ? "week" : "earlier";
		}
		/**
		* Sort items newest first and split them into recency groups; empty groups are
		* omitted.
		* @param items - the items to group.
		* @param at - the instant each item is ordered and bucketed by.
		* @param now - the current instant.
		* @param timeZone - Host IANA zone.
		*/
		function groupByRecency(items, at, now, timeZone) {
			let sorted = [...items].sort((left, right) => at(right) - at(left)), buckets = /* @__PURE__ */ new Map();
			for (let item of sorted) {
				let group = recencyGroup(at(item), now, timeZone), list = buckets.get(group) ?? [];
				list.push(item), buckets.set(group, list);
			}
			return RECENCY_GROUPS.filter((group) => buckets.has(group)).map((group) => ({
				group,
				items: buckets.get(group)
			}));
		}
		/** Columns that render compact by default: the long settled column. */
		let DEFAULT_COMPACT_COLUMNS = ["done"], COMPACT_COLUMNS_KEY = "dsh.taskBoard.compactColumns.v1", STATUSES = [
			"backlog",
			"todo",
			"running",
			"done",
			"failed"
		];
		/**
		* Read the columns the user set to compact. A missing, unreadable or malformed
		* value falls back to the default rather than failing the board.
		* @param storage - browser storage (absent outside a browser).
		*/
		function readCompactColumns(storage) {
			try {
				let raw = storage?.getItem(COMPACT_COLUMNS_KEY);
				if (raw == null) return [...DEFAULT_COMPACT_COLUMNS];
				let parsed = JSON.parse(raw);
				return Array.isArray(parsed) ? STATUSES.filter((status) => parsed.includes(status)) : [...DEFAULT_COMPACT_COLUMNS];
			} catch {
				return [...DEFAULT_COMPACT_COLUMNS];
			}
		}
		/**
		* Persist the compact columns; a storage failure (quota, privacy mode) only
		* loses the preference.
		* @param storage - browser storage (absent outside a browser).
		* @param columns - the compact columns.
		*/
		function writeCompactColumns(storage, columns) {
			try {
				storage?.setItem(COMPACT_COLUMNS_KEY, JSON.stringify(STATUSES.filter((status) => columns.includes(status))));
			} catch {}
		}
		// src/client/board/status-key.ts
		/** Task status → locale key (board column titles and the detail badge). */
		let STATUS_KEY = {
			backlog: "board.status.backlog",
			todo: "board.status.todo",
			running: "board.status.running",
			done: "board.status.done",
			failed: "board.status.failed"
		}, VERIFICATION_PHASE_KEY = {
			off: "running.executing",
			executing: "running.executing",
			verifying: "running.verifying",
			repairing: "running.repairing",
			passed: "running.verificationPassed",
			failed: "running.verificationFailed",
			invalid: "running.verificationInvalid"
		};
		/**
		* The acceptance label for one open execution, or undefined when acceptance
		* does not govern it (the switch was off at start, the run never became a goal
		* run, or a teammate is covered by its Lead).
		* @param verification - the execution's acceptance state.
		* @returns the locale key to render, or undefined for the historical label.
		*/
		function verificationRunningKey(verification) {
			if (verification !== void 0 && verification.applicability === "enforced") return VERIFICATION_PHASE_KEY[verificationPhase(verification)];
		}
		// \0task-board-marked
		/**
		* marked v18.1.1 - a markdown parser
		* Copyright (c) 2018-2026, MarkedJS. (MIT License)
		* Copyright (c) 2011-2018, Christopher Jeffrey. (MIT License)
		* https://github.com/markedjs/marked
		*/
		/**
		* DO NOT EDIT THIS FILE
		* The code in this file is generated from files in ./src/
		*/
		function B() {
			return {
				async: !1,
				breaks: !1,
				extensions: null,
				gfm: !0,
				hooks: null,
				pedantic: !1,
				renderer: null,
				silent: !1,
				tokenizer: null,
				walkTokens: null
			};
		}
		var y = B();
		function V(a) {
			y = a;
		}
		var M = { exec: () => null };
		function D(a) {
			let e = [];
			return (t) => {
				let n = Math.max(0, Math.min(3, t - 1)), i = e[n];
				return i || (i = a(n), e[n] = i), i;
			};
		}
		function h(a, e = "") {
			let t = typeof a == "string" ? a : a.source, n = {
				replace: (i, r) => {
					let o = typeof r == "string" ? r : r.source;
					return o = o.replace(x.caret, "$1"), t = t.replace(i, o), n;
				},
				getRegex: () => new RegExp(t, e)
			};
			return n;
		}
		var ze = ((a = "") => {
			try {
				return !!RegExp("(?<=1)(?<!1)" + a);
			} catch {
				return !1;
			}
		})(), x = {
			codeRemoveIndent: /^(?: {0,3}\t| {1,4})/gm,
			outputLinkReplace: /\\([\[\]])/g,
			indentCodeCompensation: /^(\s+)(?:```)/,
			beginningSpace: /^\s+/,
			endingHash: /#$/,
			startingSpaceChar: /^ /,
			endingSpaceChar: / $/,
			endingSpaceTabChar: /[ \t]$/,
			nonSpaceChar: /[^ ]/,
			newLineCharGlobal: /\n/g,
			tabCharGlobal: /\t/g,
			leadingSpaceTab: /^[ \t]+/,
			multipleSpaceGlobal: /\s+/g,
			blankLine: /^[ \t]*$/,
			doubleBlankLine: /\n[ \t]*\n[ \t]*$/,
			blockquoteStart: /^ {0,3}>/,
			blockquoteSetextReplace: /\n {0,3}((?:=+|-+) *)(?=\n|$)/g,
			blockquoteSetextReplace2: /^ {0,3}>[ \t]?/gm,
			listReplaceNesting: /^ {1,4}(?=( {4})*[^ ])/g,
			listIsTask: /^\[[ xX]\] +\S/,
			listReplaceTask: /^\[[ xX]\] +/,
			listTaskCheckbox: /\[[ xX]\]/,
			anyLine: /\n.*\n/,
			hrefBrackets: /^<(.*)>$/,
			tableDelimiter: /[:|]/,
			tableAlignChars: /^\||\| *$/g,
			tableRowBlankLine: /\n[ \t]*$/,
			tableAlignRight: /^ *-+: *$/,
			tableAlignCenter: /^ *:-+: *$/,
			tableAlignLeft: /^ *:-+ *$/,
			startATag: /^<a /i,
			endATag: /^<\/a>/i,
			startPreScriptTag: /^<(pre|code|kbd|script)(\s|>)/i,
			endPreScriptTag: /^<\/(pre|code|kbd|script)(\s|>)/i,
			startAngleBracket: /^</,
			endAngleBracket: />$/,
			pedanticHrefTitle: /^([^'"]*[^\s])\s+(['"])(.*)\2/,
			unicodeAlphaNumeric: /[\p{L}\p{N}]/u,
			numericCharacterReference: /&#(?:(\d{1,7})|[Xx]([A-Fa-f0-9]{1,6}));/,
			numericCharacterReferenceOrAmpersand: /&#(?:(\d{1,7})|[Xx]([A-Fa-f0-9]{1,6}));|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g,
			escapeTest: /[&<>"']/,
			escapeReplace: /[&<>"']/g,
			escapeTestNoEncode: /[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/,
			escapeReplaceNoEncode: /[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g,
			caret: /(^|[^\[])\^/g,
			percentDecode: /%25/g,
			findPipe: /\|/g,
			splitPipe: / \|/,
			slashPipe: /\\\|/g,
			carriageReturn: /\r\n|\r/g,
			spaceLine: /^ +$/gm,
			notSpaceStart: /^\S*/,
			endingNewline: /\n$/,
			listItemRegex: (a) => RegExp(`^( {0,3}${a})((?:[	 ][^\\n]*)?(?:\\n|$))`),
			nextBulletRegex: D((a) => RegExp(`^ {0,${a}}(?:[*+-]|\\d{1,9}[.)])((?:[ 	][^\\n]*)?(?:\\n|$))`)),
			hrRegex: D((a) => RegExp(`^ {0,${a}}((?:-[ 	]*){3,}|(?:_[ 	]*){3,}|(?:\\*[ 	]*){3,})(?:\\n+|$)`)),
			fencesBeginRegex: D((a) => RegExp(`^ {0,${a}}(?:\`\`\`|~~~)`)),
			headingBeginRegex: D((a) => RegExp(`^ {0,${a}}#`)),
			htmlBeginRegex: D((a) => RegExp(`^ {0,${a}}(?:</?(?:${Q})(?: +|$|/?>)|<(?:(?:script|pre|style|textarea)(?:[\\s>]|$)|!--)|<\\?|<![A-Za-z]|<!\\[CDATA\\[)`, "i")),
			blockquoteBeginRegex: D((a) => RegExp(`^ {0,${a}}>`))
		}, Ee = /^(?:[ \t]*(?:\n|$))+/, Me = /^((?: {4}| {0,3}\t)[^\n]+(?:\n(?:[ \t]*(?:\n|$))*)?)+/, Ce = /^ {0,3}(`{3,}(?=[^`\n]*(?:\n|$))|~{3,})([^\n]*)(?:\n|$)(?:|([\s\S]*?)(?:\n|$))(?: {0,3}\1[~`]* *(?=\n|$)|$)/, N = /^ {0,3}((?:-[\t ]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/, Ie = /^ {0,3}(#{1,6})(?=\s|$)(.*)(?:\n+|$)/, Y = / {0,3}(?:[*+-]|\d{1,9}[.)])/, fe = /^(?!bull |blockCode|fences|blockquote|heading|html|table)((?:.|\n(?!\s*?\n|bull |fences|blockquote|heading|hr|html|table))+?)\n {0,3}(=+|-+) *(?:\n+|$)/, me = h(fe).replace(/bull/g, Y).replace(/blockCode/g, /(?: {4}| {0,3}\t)/).replace(/fences/g, / {0,3}(?:`{3,}|~{3,})/).replace(/blockquote/g, / {0,3}>/).replace(/heading/g, / {0,3}#{1,6}(?:\s|$)/).replace(/hr/g, / {0,3}(?:(?:-[\t ]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/).replace(/html/g, / {0,3}<[^\n>]+>\n/).replace(/\|table/g, "").getRegex(), Be = h(fe).replace(/bull/g, Y).replace(/blockCode/g, /(?: {4}| {0,3}\t)/).replace(/fences/g, / {0,3}(?:`{3,}|~{3,})/).replace(/blockquote/g, / {0,3}>/).replace(/heading/g, / {0,3}#{1,6}(?:\s|$)/).replace(/hr/g, / {0,3}(?:(?:-[\t ]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/).replace(/html/g, / {0,3}<[^\n>]+>\n/).replace(/table/g, / {0,3}\|?(?:[:\- ]*\|)+[\:\- ]*\n/).getRegex(), ee = /^([^\n]+(?:\n(?!hr|heading|lheading|blockquote|fences|list|html|table|[ \t]+\n)[^\n]+)*)/, De = /^[^\n]+/, te = /(?!\s*\])(?:\\[\s\S]|[^\[\]\\])+/, qe = h(/^ {0,3}\[(label)\]: *(?:\n[ \t]*)?([^<\s][^\s]*|<.*?>)(?:(?: +(?:\n[ \t]*)?| *\n[ \t]*)(title))? *(?:\n+|$)/).replace("label", te).replace("title", /(?:"(?:\\"?|[^"\\])*"|'[^'\n]*(?:\n[^'\n]+)*\n?'|\([^()]*\))/).getRegex(), Ze = h(/^(bull)([ \t][^\n]*?)?(?:\n|$)/).replace(/bull/g, Y).getRegex(), Q = "address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|meta|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul", ne = /<!--(?:-?>|[\s\S]*?(?:-->|$))/, ve = h("^ {0,3}(?:<(script|pre|style|textarea)[\\s>][\\s\\S]*?(?:</\\1>[^\\n]*\\n*|$)|comment[^\\n]*(\\n+|$)|<\\?[\\s\\S]*?(?:\\?>[^\\n]*\\n*|$)|<![A-Z][\\s\\S]*?(?:>[^\\n]*\\n*|$)|<!\\[CDATA\\[[\\s\\S]*?(?:\\]\\]>[^\\n]*\\n*|$)|</?(tag)(?: +|\\n|/?>)[\\s\\S]*?(?:(?:\\n[ 	]*)+\\n|$)|<(?!(?:script|pre|style|textarea)(?![a-z0-9-]))([a-z][a-z0-9-]*)(?:attribute)*? */?>(?=[ \\t]*(?:\\n|$))[\\s\\S]*?(?:(?:\\n[ 	]*)+\\n|$)|</[a-z][a-z0-9-]*\\s*>(?=[ \\t]*(?:\\n|$))[\\s\\S]*?(?:(?:\\n[ 	]*)+\\n|$))", "i").replace("comment", ne).replace("tag", Q).replace("attribute", / +[a-zA-Z:_][\w.:-]*(?: *= *"[^"\n]*"| *= *'[^'\n]*'| *= *[^\s"'=<>`]+)?/).getRegex(), xe = (a) => h(ee).replace("hr", N).replace("heading", " {0,3}#{1,6}(?:\\s|$)").replace("|lheading", "").replace("|table", "").replace("blockquote", " {0,3}>").replace("fences", " {0,3}(?:`{3,}(?=[^`\\n]*(?:\\n|$))|~~~)[^\\n]*(?:\\n|$)").replace("list", a).replace("html", " {0,3}(?:</?(?:tag)(?: +|\\n|/?>)|<(?:(?:script|pre|style|textarea)(?:[\\s>]|$)|!--)|<\\?|<![A-Za-z]|<!\\[CDATA\\[)").replace("tag", Q).getRegex(), He = xe(/ {0,3}(?:[*+-]|1[.)])[ \t]+[^ \t\n]/), Ge = xe(/ {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]|\n|$)/), re = {
			blockquote: h(/^( {0,3}> ?(paragraph|[^\n]*)(?:\n|$))+/).replace("paragraph", Ge).getRegex(),
			code: Me,
			def: qe,
			fences: Ce,
			heading: Ie,
			hr: N,
			html: ve,
			lheading: me,
			list: Ze,
			newline: Ee,
			paragraph: He,
			table: M,
			text: De
		}, de = h("^ *([^\\n ].*)\\n {0,3}((?:\\| *)?:?-+:? *(?:\\| *:?-+:? *)*(?:\\| *)?)(?:\\n((?:(?! *\\n|hr|heading|blockquote|code|fences|list|html).*(?:\\n|$))*)\\n*|$)").replace("hr", N).replace("heading", " {0,3}#{1,6}(?:\\s|$)").replace("blockquote", " {0,3}>").replace("code", "(?: {4}| {0,3}	)[^\\n]").replace("fences", " {0,3}(?:`{3,}(?=[^`\\n]*(?:\\n|$))|~~~)[^\\n]*(?:\\n|$)").replace("list", " {0,3}(?:[*+-]|1[.)])[ \\t]").replace("html", " {0,3}(?:</?(?:tag)(?: +|\\n|/?>)|<(?:(?:script|pre|style|textarea)(?:[\\s>]|$)|!--)|<\\?|<![A-Za-z]|<!\\[CDATA\\[)").replace("tag", Q).getRegex(), Qe = {
			...re,
			lheading: Be,
			table: de,
			paragraph: h(ee).replace("hr", N).replace("heading", " {0,3}#{1,6}(?:\\s|$)").replace("|lheading", "").replace("table", de).replace("blockquote", " {0,3}>").replace("fences", " {0,3}(?:`{3,}(?=[^`\\n]*(?:\\n|$))|~~~)[^\\n]*(?:\\n|$)").replace("list", " {0,3}(?:[*+-]|1[.)])[ \\t]+[^ \\t\\n]").replace("html", " {0,3}(?:</?(?:tag)(?: +|\\n|/?>)|<(?:(?:script|pre|style|textarea)(?:[\\s>]|$)|!--)|<\\?|<![A-Za-z]|<!\\[CDATA\\[)").replace("tag", Q).getRegex()
		}, je = {
			...re,
			html: h("^ *(?:comment *(?:\\n|\\s*$)|<(tag)[\\s\\S]+?</\\1> *(?:\\n{2,}|\\s*$)|<tag(?:\"[^\"]*\"|'[^']*'|\\s[^'\"/>\\s]*)*?/?> *(?:\\n{2,}|\\s*$))").replace("comment", ne).replace(/tag/g, "(?!(?:a|em|strong|small|s|cite|q|dfn|abbr|data|time|code|var|samp|kbd|sub|sup|i|b|u|mark|ruby|rt|rp|bdi|bdo|span|br|wbr|ins|del|img)\\b)\\w+(?!:|[^\\w\\s@]*@)\\b").getRegex(),
			def: /^ *\[([^\]]+)\]: *<?([^\s>]+)>?(?: +(["(][^\n]+[")]))? *(?:\n+|$)/,
			heading: /^(#{1,6})(.*)(?:\n+|$)/,
			fences: M,
			lheading: /^(.+?)\n {0,3}(=+|-+) *(?:\n+|$)/,
			paragraph: h(ee).replace("hr", N).replace("heading", " *#{1,6} *[^\n]").replace("lheading", me).replace("|table", "").replace("blockquote", " {0,3}>").replace("|fences", "").replace("|list", "").replace("|html", "").replace("|tag", "").getRegex()
		}, Fe = /^\\([!"#$%&'()*+,\-./:;<=>?@\[\]\\^_`{|}~])/, Ue = /^(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/, be = /^( {2,}|\\)\n(?!\s*$)[ \t]*/, Ke = /^(`+|[^`])(?:(?= {2,}\n)|[\s\S]*?(?:(?=[\\<!\[`*_]|\b_|$)|[^ ](?= {2,}\n)))/, S = /[\p{P}\p{S}]/u, q = /[\s\p{P}\p{S}]/u, j = /[^\s\p{P}\p{S}]/u, Xe = h(/^((?![*_])punctSpace)/, "u").replace(/punctSpace/g, q).getRegex(), We = /[\p{Pi}\p{Ps}"']/u, Re = /(?!~)[\p{P}\p{S}]/u, Ve = /(?!~)[\s\p{P}\p{S}]/u, Je = /(?:[^\s\p{P}\p{S}]|~)/u, Ye = h(/link|precode-code|html/, "g").replace("link", /\[(?:[^\[\]`]|(?<a>`+)[^`]+\k<a>(?!`))*?\]\((?:\\[\s\S]|[^\\\(\)]|\((?:\\[\s\S]|[^\\\(\)])*\))*\)/).replace("precode-", ze ? "(?<!`)()" : "(^^|[^`])").replace("code", /(?<b>`+)[^`]+\k<b>(?!`)/).replace("html", /<(?! )[^<>]*?>/).getRegex(), Te = /^(?:\*+(?:((?!\*)punct)|([^\s*]))?)|^_+(?:((?!_)punct)|([^\s_]))?/, et = h(Te, "u").replace(/punct/g, S).getRegex(), tt = h(Te, "u").replace(/punct/g, Re).getRegex(), rt = h(/^(?:\*+(?:((?!\*)(?!openQuote)punct)|([^\s*]))?)|^_+(?:((?!_)(?!openQuote)punct)|([^\s_]))?/, "u").replace(/openQuote/g, We).replace(/punct/g, S).getRegex(), Oe = "^[^_*]*?__[^_*]*?\\*[^_*]*?(?=__)|[^*]+(?=[^*])|(?!\\*)punct(\\*+)(?=[\\s]|$)|notPunctSpace(\\*+)(?!\\*)(?=punctSpace|$)|(?!\\*)punctSpace(\\*+)(?=notPunctSpace)|[\\s](\\*+)(?!\\*)(?=punct)|(?!\\*)punct(\\*+)(?!\\*)(?=punct)|notPunctSpace(\\*+)(?=notPunctSpace)", st = h(Oe, "gu").replace(/notPunctSpace/g, j).replace(/punctSpace/g, q).replace(/punct/g, S).getRegex(), it = h(Oe, "gu").replace(/notPunctSpace/g, Je).replace(/punctSpace/g, Ve).replace(/punct/g, Re).getRegex(), at = h("^[^_*]*?__[^_*]*?\\*[^_*]*?(?=__)|[^*]+(?=[^*])|(?!\\*)punct(\\*+)(?=[\\s]|$)|notPunctSpace(\\*+)(?!\\*)(?=punctSpace|$)|(?!\\*)[\\s](\\*+)(?=notPunctSpace)|[\\s](\\*+)(?!\\*)(?=punct)|(?!\\*)punct(\\*+)(?!\\*)(?=punct)|(?:(?!\\*)punct|notPunctSpace)(\\*+)(?!\\*)(?=notPunctSpace)", "gu").replace(/notPunctSpace/g, j).replace(/punctSpace/g, q).replace(/punct/g, S).getRegex(), lt = h("^[^_*]*?\\*\\*[^_*]*?_[^_*]*?(?=\\*\\*)|[^_]+(?=[^_])|(?!_)punct(_+)(?=[\\s]|$)|notPunctSpace(_+)(?!_)(?=punctSpace|$)|(?!_)punctSpace(_+)(?=notPunctSpace)|[\\s](_+)(?!_)(?=punct)|(?!_)punct(_+)(?!_)(?=punct)", "gu").replace(/notPunctSpace/g, j).replace(/punctSpace/g, q).replace(/punct/g, S).getRegex(), pt = h("^[^_*]*?\\*\\*[^_*]*?_[^_*]*?(?=\\*\\*)|[^_]+(?=[^_])|(?!_)punct(_+)(?=[\\s]|$)|notPunctSpace(_+)(?!_)(?=punctSpace|$)|(?!_)[\\s](_+)(?=notPunctSpace)|[\\s](_+)(?!_)(?=punct)|(?!_)punct(_+)(?!_)(?=punct)|(?:(?!_)punct|notPunctSpace)(_+)(?!_)(?=notPunctSpace)", "gu").replace(/notPunctSpace/g, j).replace(/punctSpace/g, q).replace(/punct/g, S).getRegex(), ct = h(/^~~?(?:((?!~)punct)|[^\s~])/, "u").replace(/punct/g, S).getRegex(), dt = h("^[^~]+(?=[^~])|(?!~)punct(~~?)(?=[\\s]|$)|notPunctSpace(~~?)(?!~)(?=punctSpace|$)|(?!~)punctSpace(~~?)(?=notPunctSpace)|[\\s](~~?)(?!~)(?=punct)|(?!~)punct(~~?)(?!~)(?=punct)|notPunctSpace(~~?)(?=notPunctSpace)", "gu").replace(/notPunctSpace/g, j).replace(/punctSpace/g, q).replace(/punct/g, S).getRegex(), kt = h(/\\(punct)/, "gu").replace(/punct/g, S).getRegex(), gt = h(/(`+)(?:[^`]|[^`][\s\S]*?[^`])\1(?!`)|`+|\\(punct)/, "gu").replace(/punct/g, S).getRegex(), ft = h(/^<(scheme:[^\s\x00-\x1f<>]*|email)>/).replace("scheme", /[a-zA-Z][a-zA-Z0-9+.-]{1,31}/).replace("email", /[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+(@)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+(?![-_])/).getRegex(), mt = h(ne).replace("(?:-->|$)", "-->").getRegex(), xt = h("^comment|^</[a-zA-Z][a-zA-Z0-9-]*\\s*>|^<[a-zA-Z][a-zA-Z0-9-]*(?:attribute)*?\\s*/?>|^<\\?[\\s\\S]*?\\?>|^<![a-zA-Z]+\\s[\\s\\S]*?>|^<!\\[CDATA\\[[\\s\\S]*?\\]\\]>").replace("comment", mt).replace("attribute", /\s+[a-zA-Z:_][\w.:-]*(?:\s*=\s*"[^"]*"|\s*=\s*'[^']*'|\s*=\s*[^\s"'=<>`]+)?/).getRegex(), we = /\[(?:\\[\s\S]|[^\[\]\\])*\]/, K = h(/(?:\[(?:brackets|\\[\s\S]|[^\[\]\\])*\]|\\[\s\S]|`+(?!`)[^`]*?`+(?!`)|``+(?=\])|[^\[\]\\`])*?/).replace("brackets", we).getRegex(), bt = h(/^!?\[(label)\]\([ \t\n]*(href)(?:(?:[ \t]+(?:\n[ \t]*)?|\n[ \t]*)(title))?[ \t\n]*\)/).replace("label", K).replace("href", /<(?:\\.|[^\n<>\\])+>|[^ \t\n\x00-\x1f]+|(?=\))/).replace("title", /"(?:\\"?|[^"\\])*"|'(?:\\'?|[^'\\])*'|\((?:\\\)?|[^)\\])*\)/).getRegex(), Rt = h(/^!?\[(label)\]\[(ref)\]/).replace("label", K).replace("ref", te).getRegex(), Tt = h(/^!?\[(ref)\](?:\[\])?/).replace("ref", te).getRegex(), ke = /(?!\s*\])(?:\\[\s\S]|[^\[\]\\]){1,999}/, Ot = h(/(?:[^\[\]\\`]*(?:\[(?:brackets|\\[\s\S]|[^\[\]\\])*\]|\\[\s\S]|`+(?!`)[^`]*?`+(?!`)|``+(?=\]))){0,999}?[^\[\]\\`]*?/).replace("brackets", we).getRegex(), wt = h("reflink|nolink(?!\\()", "g").replace("reflink", h(/^!?\[(label)\]\[(ref)\]/).replace("label", Ot).replace("ref", ke).getRegex()).replace("nolink", h(/^!?\[(ref)\](?:\[\])?/).replace("ref", ke).getRegex()).getRegex(), ge = /[hH][tT][tT][pP][sS]?|[fF][tT][pP]/, yt = h(/(?:mailto:email|xmpp:email(?:\/[A-Za-z0-9@.]+)?)/).replace(/email/g, /[A-Za-z0-9._+-]+@[a-zA-Z0-9-_]+(?:\.[a-zA-Z0-9-_]*[a-zA-Z0-9])+(?![\w-])/).getRegex(), se = {
			_backpedal: M,
			anyPunctuation: kt,
			anyPunctuationOutsideCode: gt,
			autolink: ft,
			blockSkip: Ye,
			br: be,
			code: Ue,
			del: M,
			delLDelim: M,
			delRDelim: M,
			emStrongLDelim: et,
			emStrongRDelimAst: st,
			emStrongRDelimUnd: lt,
			escape: Fe,
			link: bt,
			nolink: Tt,
			punctuation: Xe,
			reflink: Rt,
			reflinkSearch: wt,
			tag: xt,
			text: Ke,
			url: M
		}, St = {
			...se,
			emStrongLDelim: rt,
			emStrongRDelimAst: at,
			emStrongRDelimUnd: pt,
			link: h(/^!?\[(label)\]\((.*?)\)/).replace("label", K).getRegex(),
			reflink: h(/^!?\[(label)\]\s*\[([^\]]*)\]/).replace("label", K).getRegex()
		}, J = {
			...se,
			emStrongRDelimAst: it,
			emStrongLDelim: tt,
			delLDelim: ct,
			delRDelim: dt,
			url: h(/^emailProtocol|^((?:protocol):\/\/|www\.)(?:[a-zA-Z0-9\-]+\.?)+[^\s<]*|^email/).replace("emailProtocol", yt).replace("protocol", ge).replace("email", /[A-Za-z0-9._+-]+(@)[a-zA-Z0-9-_]+(?:\.[a-zA-Z0-9-_]*[a-zA-Z0-9])+(?![\w-])/).getRegex(),
			_backpedal: /(?:[^?!.,:;*_'"~()&]+|\([^)]*\)|&(?![a-zA-Z0-9]+;$)|[?!.,:;*_'"~)]+(?!$))+/,
			del: /^(~~?)(?=[^\s~])((?:\\[\s\S]|[^\\])*?(?:\\[\s\S]|[^\s~\\]))\1(?=[^~]|$)/,
			text: h(/^(?:[^a-zA-Z0-9](?=emailProtocol)|(`+|~+|[^`~])(?:(?=[`~])|(?= {2,}\n)|(?=[a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-]+@)|[\s\S]*?(?:(?=[\\<!\[`*~_]|\b_|protocol:\/\/|www\.|$)|[^ ](?= {2,}\n)|[^a-zA-Z0-9](?=emailProtocol)|[^a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-](?=[a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-]+@))))/).replace("protocol", ge).replace(/emailProtocol/g, /(?:mailto|xmpp):/).getRegex()
		}, _t = {
			...J,
			br: h(be).replace("{2,}", "*").getRegex(),
			text: h(J.text).replace("\\b_", "\\b_| {2,}\\n").replace(/\{2,\}/g, "*").getRegex()
		}, F = {
			normal: re,
			gfm: Qe,
			pedantic: je
		}, Z = {
			normal: se,
			gfm: J,
			breaks: _t,
			pedantic: St
		}, $t = {
			"&": "&amp;",
			"<": "&lt;",
			">": "&gt;",
			"\"": "&quot;",
			"'": "&#39;"
		}, Pe = (a) => $t[a];
		function w(a, e) {
			if (e) {
				if (x.escapeTest.test(a)) return a.replace(x.escapeReplace, Pe);
			} else if (x.escapeTestNoEncode.test(a)) return a.replace(x.escapeReplaceNoEncode, Pe);
			return a;
		}
		function ye(a) {
			return x.numericCharacterReference.test(a) ? a.replace(x.numericCharacterReferenceOrAmpersand, (e, t, n) => {
				if (t === void 0 && n === void 0) return "&amp;";
				let i = t === void 0 ? Number.parseInt(n, 16) : Number.parseInt(t, 10);
				return i === 0 || i > 1114111 || i >= 55296 && i <= 57343 ? "�" : i === 38 ? "&amp;" : String.fromCodePoint(i);
			}) : a;
		}
		function ie(a) {
			try {
				a = encodeURI(a).replace(x.percentDecode, "%");
			} catch {
				return null;
			}
			return a;
		}
		function oe(a, e) {
			let n = a.replace(x.findPipe, (r, o, s) => {
				let l = !1, u = o;
				for (; --u >= 0 && s[u] === "\\";) l = !l;
				return l ? "|" : " |";
			}).split(x.splitPipe), i = 0;
			if (n[0].trim() || n.shift(), n.length > 0 && !n.at(-1)?.trim() && n.pop(), e) {
				if (n.length > e) n.splice(e);
				else for (; n.length < e;) n.push("");
			}
			for (; i < n.length; i++) n[i] = n[i].trim().replace(x.slashPipe, "|");
			return n;
		}
		function A(a, e, t) {
			let n = a.length;
			if (n === 0) return "";
			let i = 0;
			for (; i < n;) {
				let r = a.charAt(n - i - 1);
				if (r === e && !t) i++;
				else if (r !== e && t) i++;
				else break;
			}
			return a.slice(0, n - i);
		}
		function ae(a) {
			let e = a.split("\n"), t = e.length - 1;
			for (; t >= 0 && x.blankLine.test(e[t]);) t--;
			return e.length - t <= 2 ? a : e.slice(0, t + 1).join("\n");
		}
		function v(a) {
			return a.trim().toLowerCase().toUpperCase().toLowerCase();
		}
		function le(a, e) {
			if (a.indexOf(e[0]) === -1 && a.indexOf(e[1]) === -1) return -1;
			let t = 0;
			for (let n = 0; n < a.length; n++) if (a[n] === "\\") n++;
			else if (a[n] === e[0]) t++;
			else if (a[n] === e[1] && (t--, t < 0)) return n;
			return t > 0 ? -2 : -1;
		}
		function X(a, e = 0) {
			let t = e, n = "";
			for (let i of a) if (i === "	") {
				let r = 4 - t % 4;
				n += " ".repeat(r), t += r;
			} else n += i, t++;
			return n;
		}
		function Se(a, e, t, n, i) {
			let r = e.href, o = e.title || null, s = a[1].replace(i.other.outputLinkReplace, "$1"), l = a[0].charAt(0) === "!", u = n.state.inLink, c = n.state.linkEmitted, p = n.state.inRawBlock;
			n.state.inLink = !0, n.state.linkEmitted = !1;
			let d = n.inlineTokens(s), g = n.state.linkEmitted;
			if (n.state.linkEmitted = c, n.state.inLink = u, !l) {
				if (g) {
					n.state.inRawBlock = p;
					return;
				}
				n.state.linkEmitted = !0;
			}
			return {
				type: l ? "image" : "link",
				raw: t,
				href: r,
				title: o,
				text: s,
				tokens: d
			};
		}
		function Lt(a, e, t) {
			let n = a.match(t.other.indentCodeCompensation);
			if (n === null) return e;
			let i = n[1];
			return e.split("\n").map((r) => {
				let o = r.match(t.other.beginningSpace);
				if (o === null) return r;
				let [s] = o;
				return r.slice(Math.min(s.length, i.length));
			}).join("\n");
		}
		function _e(a, e, t, n) {
			if (!e.includes("<")) return !1;
			for (let i = 0; i < e.length; i++) {
				if (e[i] === "\\") {
					i++;
					continue;
				}
				if (e[i] === "`") {
					let s = n.inline.code.exec(e.slice(i));
					if (s) {
						i += s[0].length - 1;
						continue;
					}
				}
				if (e[i] !== "<") continue;
				let r = a.slice(t + i), o = n.inline.tag.exec(r) || n.inline.autolink.exec(r);
				if (o) {
					if (o[0].length > e.length - i) return !0;
					i += o[0].length - 1;
				}
			}
			return !1;
		}
		var _ = class {
			options;
			rules;
			lexer;
			constructor(e) {
				this.options = e || y;
			}
			space(e) {
				let t = this.rules.block.newline.exec(e);
				if (t && t[0].length > 0) return {
					type: "space",
					raw: t[0]
				};
			}
			code(e) {
				let t = this.rules.block.code.exec(e);
				if (t) {
					let n = this.options.pedantic ? t[0] : ae(t[0]);
					return {
						type: "code",
						raw: n,
						codeBlockStyle: "indented",
						text: n.replace(this.rules.other.codeRemoveIndent, "")
					};
				}
			}
			fences(e) {
				let t = this.rules.block.fences.exec(e);
				if (t) {
					let n = t[0], i = Lt(n, t[3] || "", this.rules);
					return {
						type: "code",
						raw: n,
						lang: t[2] ? t[2].trim().replace(this.rules.inline.anyPunctuation, "$1") : t[2],
						text: i
					};
				}
			}
			heading(e) {
				let t = this.rules.block.heading.exec(e);
				if (t) {
					let n = t[2].trim();
					if (this.rules.other.endingHash.test(n)) {
						let i = A(n, "#");
						(this.options.pedantic || !i || this.rules.other.endingSpaceTabChar.test(i)) && (n = i.trim());
					}
					return {
						type: "heading",
						raw: A(t[0], "\n"),
						depth: t[1].length,
						text: n,
						tokens: this.lexer.inline(n)
					};
				}
			}
			hr(e) {
				let t = this.rules.block.hr.exec(e);
				if (t) return {
					type: "hr",
					raw: A(t[0], "\n")
				};
			}
			blockquote(e) {
				let t = this.rules.block.blockquote.exec(e);
				if (t) {
					let n = A(t[0], "\n").split("\n"), i = "", r = "", o = [];
					for (; n.length > 0;) {
						let s = !1, l = [], u = 0;
						for (; u < n.length; u++) if (this.rules.other.blockquoteStart.test(n[u])) l.push(n[u]), s = !0;
						else if (!s) l.push(n[u]);
						else break;
						n = n.slice(u);
						let c = l.join("\n"), p = c.replace(this.rules.other.blockquoteSetextReplace, "\n    $1").replace(this.rules.other.blockquoteSetextReplace2, "");
						i = i ? `${i}
${c}` : c, r = r ? `${r}
${p}` : p;
						let d = this.lexer.state.top;
						if (this.lexer.state.top = !0, this.lexer.blockTokens(p, o, !0), this.lexer.state.top = d, n.length === 0) break;
						let g = o.at(-1);
						if (g?.type === "code" || g?.type === "heading" || g?.type === "hr" || g?.type === "html") break;
						if (g?.type === "blockquote") {
							let k = g, P = n.join("\n"), R = k.raw + "\n" + P.replace(this.rules.other.blockquoteSetextReplace2, ""), m = this.blockquote(R);
							o[o.length - 1] = m;
							let E = R.substring(m.raw.length).replace(/^\n/, ""), b = E ? E.split("\n").length : 0, H = b ? n.slice(0, -b) : n;
							H.length > 0 && (i = `${i}
${H.join("\n")}`), r = r.substring(0, r.length - k.text.length) + m.text;
							break;
						}
						if (g?.type === "list") {
							let k = g, P = k.raw + "\n" + n.join("\n"), R = this.list(P);
							o[o.length - 1] = R, i = i.substring(0, i.length - g.raw.length) + R.raw, r = r.substring(0, r.length - k.raw.length) + R.raw, n = P.substring(o.at(-1).raw.length).split("\n");
						}
					}
					return {
						type: "blockquote",
						raw: i,
						tokens: o,
						text: r
					};
				}
			}
			list(e) {
				let t = this.rules.block.list.exec(e);
				if (t) {
					let n = e, i = () => n.length - e.length, r = t[1].trim(), o = r.length > 1, s = {
						type: "list",
						raw: "",
						ordered: o,
						start: o ? +r.slice(0, -1) : "",
						loose: !1,
						items: []
					};
					r = o ? `\\d{1,9}\\${r.slice(-1)}` : `\\${r}`, this.options.pedantic && (r = o ? r : "[*+-]");
					let l = this.rules.other.listItemRegex(r), u = !1;
					for (; e;) {
						let p = !1, d = "";
						if (!(t = l.exec(e)) || this.rules.block.hr.test(e)) break;
						let g = i();
						e = e.substring(t[0].length);
						let k = t[2].split("\n", 1)[0], P = t[1].length, R = this.options.pedantic ? X(k, P) : k.replace(this.rules.other.leadingSpaceTab, (W) => X(W, P)), m = e.split("\n", 1)[0], E = !R.trim(), b = 0;
						if (this.options.pedantic ? (b = 2, d = R.trimStart()) : E ? b = P + 1 : (b = R.search(this.rules.other.nonSpaceChar), b = b > 4 ? 1 : b, d = R.slice(b), b += P), E && this.rules.other.blankLine.test(m) && (e = e.substring(m.length + 1), p = !0), !p) {
							let W = this.rules.other.nextBulletRegex(b), ue = this.rules.other.hrRegex(b), pe = this.rules.other.fencesBeginRegex(b), ce = this.rules.other.headingBeginRegex(b), $e = this.rules.other.htmlBeginRegex(b), Le = this.rules.other.blockquoteBeginRegex(b);
							for (; e;) {
								let he = e.split("\n", 1)[0], G;
								if (m = he, this.options.pedantic ? (m = m.replace(this.rules.other.listReplaceNesting, "  "), G = m) : G = m.replace(this.rules.other.leadingSpaceTab, (Ae) => X(Ae)), pe.test(m) || ce.test(m) || $e.test(m) || Le.test(m) || W.test(m) || ue.test(m)) break;
								if (G.search(this.rules.other.nonSpaceChar) >= b || !m.trim()) d += "\n" + G.slice(b);
								else {
									if (E || R.replace(this.rules.other.tabCharGlobal, "    ").search(this.rules.other.nonSpaceChar) >= 4 || pe.test(R) || ce.test(R) || ue.test(R)) break;
									d += "\n" + m;
								}
								E = !m.trim(), e = e.substring(he.length + 1), R = G.slice(b);
							}
						}
						let H = n.slice(g, i());
						s.loose || (u ? s.loose = !0 : this.rules.other.doubleBlankLine.test(H) && (u = !0)), s.items.push({
							type: "list_item",
							raw: H,
							task: !!this.options.gfm && this.rules.other.listIsTask.test(d),
							loose: !1,
							text: d,
							tokens: []
						});
					}
					let c = s.items.at(-1);
					if (c) c.raw = c.raw.trimEnd(), c.text = c.text.trimEnd();
					else return;
					s.raw = n.slice(0, i()).trimEnd();
					for (let p of s.items) if (this.lexer.state.top = !1, p.tokens = this.lexer.blockTokens(p.text, []), !s.loose) {
						let d = p.tokens.filter((k) => k.type === "space");
						s.loose = d.length > 0 && d.some((k) => this.rules.other.anyLine.test(k.raw));
					}
					for (let p of s.items) {
						let d = p.tokens[0];
						if (p.task && (d?.type === "text" || d?.type === "paragraph")) {
							p.text = p.text.replace(this.rules.other.listReplaceTask, ""), d.raw = d.raw.replace(this.rules.other.listReplaceTask, ""), d.text = d.text.replace(this.rules.other.listReplaceTask, "");
							for (let k = this.lexer.inlineQueue.length - 1; k >= 0; k--) if (this.rules.other.listIsTask.test(this.lexer.inlineQueue[k].src)) {
								this.lexer.inlineQueue[k].src = this.lexer.inlineQueue[k].src.replace(this.rules.other.listReplaceTask, "");
								break;
							}
							let g = this.rules.other.listTaskCheckbox.exec(p.raw);
							if (g) {
								let k = {
									type: "checkbox",
									raw: g[0] + " ",
									checked: g[0] !== "[ ]"
								};
								p.checked = k.checked, s.loose ? p.tokens[0] && ["paragraph", "text"].includes(p.tokens[0].type) && "tokens" in p.tokens[0] && p.tokens[0].tokens ? (p.tokens[0].raw = k.raw + p.tokens[0].raw, p.tokens[0].text = k.raw + p.tokens[0].text, p.tokens[0].tokens.unshift(k)) : p.tokens.unshift({
									type: "paragraph",
									raw: k.raw,
									text: k.raw,
									tokens: [k]
								}) : p.tokens.unshift(k);
							}
						} else p.task &&= !1;
					}
					if (s.loose) for (let p of s.items) {
						p.loose = !0;
						for (let d of p.tokens) d.type === "text" && (d.type = "paragraph");
					}
					return s;
				}
			}
			html(e) {
				let t = this.rules.block.html.exec(e);
				if (t) {
					let n = ae(t[0]);
					return {
						type: "html",
						block: !0,
						raw: n,
						pre: t[1] === "pre" || t[1] === "script" || t[1] === "style",
						text: n
					};
				}
			}
			def(e) {
				let t = this.rules.block.def.exec(e);
				if (t) {
					if (!this.rules.other.startAngleBracket.test(t[2]) && le(t[2], "()") !== -1) return;
					let n = v(t[1]).replace(this.rules.other.multipleSpaceGlobal, " "), i = t[2] ? t[2].replace(this.rules.other.hrefBrackets, "$1").replace(this.rules.inline.anyPunctuation, "$1") : "", r = t[3] ? t[3].substring(1, t[3].length - 1).replace(this.rules.inline.anyPunctuation, "$1") : t[3];
					return {
						type: "def",
						tag: n,
						raw: A(t[0], "\n"),
						href: i,
						title: r
					};
				}
			}
			table(e) {
				let t = this.rules.block.table.exec(e);
				if (!t || !this.rules.other.tableDelimiter.test(t[2])) return;
				let n = oe(t[1]), i = t[2].replace(this.rules.other.tableAlignChars, "").split("|"), r = t[3]?.trim() ? t[3].replace(this.rules.other.tableRowBlankLine, "").split("\n") : [], o = {
					type: "table",
					raw: A(t[0], "\n"),
					header: [],
					align: [],
					rows: []
				};
				if (n.length === i.length) {
					for (let s of i) this.rules.other.tableAlignRight.test(s) ? o.align.push("right") : this.rules.other.tableAlignCenter.test(s) ? o.align.push("center") : this.rules.other.tableAlignLeft.test(s) ? o.align.push("left") : o.align.push(null);
					for (let s = 0; s < n.length; s++) o.header.push({
						text: n[s],
						tokens: this.lexer.inline(n[s]),
						header: !0,
						align: o.align[s]
					});
					for (let s of r) o.rows.push(oe(s, o.header.length).map((l, u) => ({
						text: l,
						tokens: this.lexer.inline(l),
						header: !1,
						align: o.align[u]
					})));
					return o;
				}
			}
			lheading(e) {
				let t = this.rules.block.lheading.exec(e);
				if (t) {
					let n = t[1].trim();
					return {
						type: "heading",
						raw: A(t[0], "\n"),
						depth: t[2].charAt(0) === "=" ? 1 : 2,
						text: n,
						tokens: this.lexer.inline(n)
					};
				}
			}
			paragraph(e) {
				let t = this.rules.block.paragraph.exec(e);
				if (t) {
					let n = t[1].charAt(t[1].length - 1) === "\n" ? t[1].slice(0, -1) : t[1];
					return {
						type: "paragraph",
						raw: t[0],
						text: n,
						tokens: this.lexer.inline(n)
					};
				}
			}
			text(e) {
				let t = this.rules.block.text.exec(e);
				if (t) return {
					type: "text",
					raw: t[0],
					text: t[0],
					tokens: this.lexer.inline(t[0])
				};
			}
			escape(e) {
				let t = this.rules.inline.escape.exec(e);
				if (t) return {
					type: "escape",
					raw: t[0],
					text: t[1]
				};
			}
			tag(e) {
				let t = this.rules.inline.tag.exec(e);
				if (t) return !this.lexer.state.inLink && this.rules.other.startATag.test(t[0]) ? this.lexer.state.inLink = !0 : this.lexer.state.inLink && this.rules.other.endATag.test(t[0]) && (this.lexer.state.inLink = !1), !this.lexer.state.inRawBlock && this.rules.other.startPreScriptTag.test(t[0]) ? this.lexer.state.inRawBlock = !0 : this.lexer.state.inRawBlock && this.rules.other.endPreScriptTag.test(t[0]) && (this.lexer.state.inRawBlock = !1), {
					type: "html",
					raw: t[0],
					inLink: this.lexer.state.inLink,
					inRawBlock: this.lexer.state.inRawBlock,
					block: !1,
					text: t[0]
				};
			}
			link(e) {
				if (this.lexer.state.linkParenPossible === !1) return;
				let t = this.rules.inline.link.exec(e);
				if (t) {
					let n = t[0].charAt(0) === "!" ? 2 : 1;
					if (!this.options.pedantic && _e(e, t[1], n, this.rules)) return;
					let i = t[2].trim();
					if (!this.options.pedantic && this.rules.other.startAngleBracket.test(i)) {
						if (!this.rules.other.endAngleBracket.test(i)) return;
						let s = A(i.slice(0, -1), "\\");
						if ((i.length - s.length) % 2 == 0) return;
					} else {
						let s = le(t[2], "()");
						if (s === -2) return;
						if (s > -1) {
							let u = (t[0].indexOf("!") === 0 ? 5 : 4) + t[1].length + s;
							t[2] = t[2].substring(0, s), t[0] = t[0].substring(0, u).trim(), t[3] = "";
						}
					}
					let r = t[2], o = "";
					if (this.options.pedantic) {
						let s = this.rules.other.pedanticHrefTitle.exec(r);
						s && (r = s[1], o = s[3]);
					} else o = t[3] ? t[3].slice(1, -1) : "";
					return r = r.trim(), this.rules.other.startAngleBracket.test(r) && (r = this.options.pedantic && !this.rules.other.endAngleBracket.test(i) ? r.slice(1) : r.slice(1, -1)), Se(t, {
						href: r && r.replace(this.rules.inline.anyPunctuation, "$1"),
						title: o && o.replace(this.rules.inline.anyPunctuation, "$1")
					}, t[0], this.lexer, this.rules);
				}
			}
			reflink(e, t) {
				let n;
				if ((n = this.rules.inline.reflink.exec(e)) || (n = this.rules.inline.nolink.exec(e))) {
					let i = n[0].charAt(0) === "!" ? 2 : 1;
					if (!this.options.pedantic && _e(e, n[1], i, this.rules)) return;
					let o = t[v((n[2] || n[1]).replace(this.rules.other.multipleSpaceGlobal, " "))];
					if (!o) {
						let s = n[0].charAt(0);
						return {
							type: "text",
							raw: s,
							text: s
						};
					}
					return Se(n, o, n[0], this.lexer, this.rules);
				}
			}
			emStrong(e, t, n = "") {
				let i = this.rules.inline.emStrongLDelim.exec(e);
				if (!(!i || !i[1] && !i[2] && !i[3] && !i[4] || i[4] && n.match(this.rules.other.unicodeAlphaNumeric)) && (!(i[1] || i[3]) || !n || this.rules.inline.punctuation.exec(n))) {
					let o = [...i[0]].length - 1, s, l, u = o, c = 0, p = i[0][0], d = n === p, g = p === "*" ? this.rules.inline.emStrongRDelimAst : this.rules.inline.emStrongRDelimUnd;
					for (g.lastIndex = 0, t = t.slice(-1 * e.length + o); (i = g.exec(t)) !== null;) {
						if (s = i[1] || i[2] || i[3] || i[4] || i[5] || i[6], !s) continue;
						if (l = [...s].length, i[3] || i[4]) {
							u += l;
							continue;
						}
						if (i[5] || i[6]) {
							if (o % 3 && !((o + l) % 3)) {
								c += l;
								continue;
							}
							if (d) break;
						}
						if (u -= l, u > 0) continue;
						l = Math.min(l, l + u + c);
						let k = [...i[0]][0].length, P = e.slice(0, o + i.index + k + l);
						if (Math.min(o, l) % 2) {
							let m = P.slice(1, -1);
							return {
								type: "em",
								raw: P,
								text: m,
								tokens: this.lexer.inlineTokens(m)
							};
						}
						let R = P.slice(2, -2);
						return {
							type: "strong",
							raw: P,
							text: R,
							tokens: this.lexer.inlineTokens(R)
						};
					}
				}
			}
			codespan(e) {
				let t = this.rules.inline.code.exec(e);
				if (t) {
					let n = t[2].replace(this.rules.other.newLineCharGlobal, " "), i = this.rules.other.nonSpaceChar.test(n), r = this.rules.other.startingSpaceChar.test(n) && this.rules.other.endingSpaceChar.test(n);
					return i && r && (n = n.substring(1, n.length - 1)), {
						type: "codespan",
						raw: t[0],
						text: n
					};
				}
			}
			br(e) {
				let t = this.rules.inline.br.exec(e);
				if (t) return {
					type: "br",
					raw: t[0]
				};
			}
			del(e, t, n = "") {
				let i = this.rules.inline.delLDelim.exec(e);
				if (i && (!i[1] || !n || this.rules.inline.punctuation.exec(n))) {
					let o = [...i[0]].length - 1, s, l, u = o, c = this.rules.inline.delRDelim;
					for (c.lastIndex = 0, t = t.slice(-1 * e.length + o); (i = c.exec(t)) !== null;) {
						if (s = i[1] || i[2] || i[3] || i[4] || i[5] || i[6], !s || (l = [...s].length, l !== o)) continue;
						if (i[3] || i[4]) {
							u += l;
							continue;
						}
						if (u -= l, u > 0) continue;
						l = Math.min(l, l + u);
						let p = [...i[0]][0].length, d = e.slice(0, o + i.index + p + l), g = d.slice(o, -o);
						return {
							type: "del",
							raw: d,
							text: g,
							tokens: this.lexer.inlineTokens(g)
						};
					}
				}
			}
			autolink(e) {
				let t = this.rules.inline.autolink.exec(e);
				if (t) {
					let n, i;
					return t[2] === "@" ? (n = t[1], i = "mailto:" + n) : (n = t[1], i = n), {
						type: "link",
						raw: t[0],
						text: n,
						href: i,
						autolink: !0,
						tokens: [{
							type: "text",
							raw: n,
							text: n
						}]
					};
				}
			}
			url(e) {
				let t;
				if (t = this.rules.inline.url.exec(e)) {
					let n, i;
					if (t[2] === "@") n = t[0], i = "mailto:" + n;
					else {
						let r;
						do
							r = t[0], t[0] = this.rules.inline._backpedal.exec(t[0])?.[0] ?? "";
						while (r !== t[0]);
						n = t[0], i = t[1] === "www." ? "http://" + t[0] : t[0];
					}
					return {
						type: "link",
						raw: t[0],
						text: n,
						href: i,
						autolink: !0,
						tokens: [{
							type: "text",
							raw: n,
							text: n
						}]
					};
				}
			}
			inlineText(e) {
				let t = this.rules.inline.text.exec(e);
				if (t) {
					let n = this.lexer.state.inRawBlock;
					return {
						type: "text",
						raw: t[0],
						text: n ? t[0] : ye(t[0]),
						escaped: n
					};
				}
			}
		}, T = class a {
			tokens;
			options;
			state;
			inlineQueue;
			tokenizer;
			constructor(e) {
				this.tokens = [], this.tokens.links = Object.create(null), this.options = e || y, this.options.tokenizer = this.options.tokenizer || new _(), this.tokenizer = this.options.tokenizer, this.tokenizer.options = this.options, this.tokenizer.lexer = this, this.inlineQueue = [], this.state = {
					inLink: !1,
					inRawBlock: !1,
					linkEmitted: !1,
					linkParenPossible: !0,
					top: !0
				};
				let t = {
					other: x,
					block: F.normal,
					inline: Z.normal
				};
				this.options.pedantic ? (t.block = F.pedantic, t.inline = Z.pedantic) : this.options.gfm && (t.block = F.gfm, t.inline = this.options.breaks ? Z.breaks : Z.gfm), this.tokenizer.rules = t;
			}
			static get rules() {
				return {
					block: F,
					inline: Z
				};
			}
			static lex(e, t) {
				return new a(t).lex(e);
			}
			static lexInline(e, t) {
				return new a(t).inlineTokens(e);
			}
			lex(e) {
				e = e.replace(x.carriageReturn, "\n"), this.blockTokens(e, this.tokens);
				for (let t = 0; t < this.inlineQueue.length; t++) {
					let n = this.inlineQueue[t];
					this.inlineTokens(n.src, n.tokens);
				}
				return this.inlineQueue = [], this.tokens;
			}
			blockTokens(e, t = [], n = !1) {
				this.tokenizer.lexer = this, this.options.pedantic && (e = e.replace(x.tabCharGlobal, "    ").replace(x.spaceLine, ""));
				let i = 1 / 0;
				for (; e;) {
					if (e.length < i) i = e.length;
					else {
						this.infiniteLoopError(e.charCodeAt(0));
						break;
					}
					let r;
					if (this.options.extensions?.block?.some((s) => (r = s.call({ lexer: this }, e, t)) ? (e = e.substring(r.raw.length), t.push(r), !0) : !1)) continue;
					if (r = this.tokenizer.space(e)) {
						e = e.substring(r.raw.length);
						let s = t.at(-1);
						r.raw.length === 1 && s !== void 0 ? s.raw += "\n" : t.push(r);
						continue;
					}
					if (r = this.tokenizer.code(e)) {
						e = e.substring(r.raw.length);
						let s = t.at(-1);
						s?.type === "paragraph" || s?.type === "text" ? (s.raw += (s.raw.endsWith("\n") ? "" : "\n") + r.raw, s.text += "\n" + r.text, this.inlineQueue.at(-1).src = s.text) : t.push(r);
						continue;
					}
					if ((r = this.tokenizer.fences(e)) || (r = this.tokenizer.heading(e)) || (r = this.tokenizer.hr(e)) || (r = this.tokenizer.blockquote(e)) || (r = this.tokenizer.list(e)) || (r = this.tokenizer.html(e))) {
						e = e.substring(r.raw.length), t.push(r);
						continue;
					}
					if (r = this.tokenizer.def(e)) {
						e = e.substring(r.raw.length);
						let s = t.at(-1);
						s?.type === "paragraph" || s?.type === "text" ? (s.raw += (s.raw.endsWith("\n") ? "" : "\n") + r.raw, s.text += "\n" + r.raw, this.inlineQueue.at(-1).src = s.text) : this.tokens.links[r.tag] || (this.tokens.links[r.tag] = {
							href: r.href,
							title: r.title
						}, t.push(r));
						continue;
					}
					if ((r = this.tokenizer.table(e)) || (r = this.tokenizer.lheading(e))) {
						e = e.substring(r.raw.length), t.push(r);
						continue;
					}
					let o = e;
					if (this.options.extensions?.startBlock) {
						let s = 1 / 0, l = e.slice(1), u;
						this.options.extensions.startBlock.forEach((c) => {
							u = c.call({ lexer: this }, l), typeof u == "number" && u >= 0 && (s = Math.min(s, u));
						}), s < 1 / 0 && s >= 0 && (o = e.substring(0, s + 1));
					}
					if (this.state.top && (r = this.tokenizer.paragraph(o))) {
						let s = t.at(-1);
						n && s?.type === "paragraph" ? (s.raw += (s.raw.endsWith("\n") ? "" : "\n") + r.raw, s.text += "\n" + r.text, this.inlineQueue.pop(), this.inlineQueue.at(-1).src = s.text) : t.push(r), n = o.length !== e.length, e = e.substring(r.raw.length);
					} else if (r = this.tokenizer.text(e)) {
						e = e.substring(r.raw.length);
						let s = t.at(-1);
						s?.type === "text" ? (s.raw += (s.raw.endsWith("\n") ? "" : "\n") + r.raw, s.text += "\n" + r.text, this.inlineQueue.pop(), this.inlineQueue.at(-1).src = s.text) : t.push(r);
					} else if (e) {
						this.infiniteLoopError(e.charCodeAt(0));
						break;
					}
				}
				return this.state.top = !0, t;
			}
			inline(e, t = []) {
				return this.inlineQueue.push({
					src: e,
					tokens: t
				}), t;
			}
			linkInText(e) {
				if (!e.includes("[")) return !1;
				let t = this.tokenizer.rules.inline.link;
				for (let n of e.matchAll(this.tokenizer.rules.inline.blockSkip)) if (t.test(n[0]) && e.charAt(n.index - 1) !== "!") return !0;
				for (let n of e.matchAll(this.tokenizer.rules.inline.reflinkSearch)) {
					let i = n[0], r = i.lastIndexOf("[");
					if (i.charAt(0) !== "!" && Object.hasOwn(this.tokens.links, v(i.slice(r + 1, -1))) && !(r > 1 && this.linkInText(i.slice(1, r - 1)))) return !0;
				}
				return !1;
			}
			inlineTokens(e, t = []) {
				this.tokenizer.lexer = this;
				let n = this.state.linkParenPossible;
				this.state.linkParenPossible = n && e.includes(")");
				try {
					return this.#e(e, t);
				} finally {
					this.state.linkParenPossible = n;
				}
			}
			#e(e, t) {
				let n = e;
				if (this.tokens.links && e.includes("[")) {
					let s = this.tokenizer.rules.inline.reflinkSearch, l = (u) => {
						let c = u.lastIndexOf("[");
						if (!Object.hasOwn(this.tokens.links, v(u.slice(c + 1, -1)))) return u;
						if (c > 1 && u.charAt(0) !== "!") {
							let p = u.slice(1, c - 1);
							if (this.linkInText(p)) return "[" + p.replace(s, l) + "][" + "a".repeat(u.length - c - 2) + "]";
						}
						return "[" + "a".repeat(u.length - 2) + "]";
					};
					n = n.replace(s, l);
				}
				n = n.replace(this.tokenizer.rules.inline.anyPunctuationOutsideCode, (s, l, u) => u ? "+".repeat(s.length) : l ? l + s.slice(l.length, -l.length).replace(/`/g, "+") + l : s), n = n.replace(this.tokenizer.rules.inline.blockSkip, (s, l, u) => {
					let c = u ? u.length : 0;
					return s.slice(0, c) + "[" + "a".repeat(s.length - c - 2) + "]";
				}), n = this.options.hooks?.emStrongMask?.call({ lexer: this }, n) ?? n;
				let i = !1, r = "", o = 1 / 0;
				for (; e;) {
					if (e.length < o) o = e.length;
					else {
						this.infiniteLoopError(e.charCodeAt(0));
						break;
					}
					i || (r = ""), i = !1;
					let s;
					if (this.options.extensions?.inline?.some((u) => (s = u.call({ lexer: this }, e, t)) ? (e = e.substring(s.raw.length), t.push(s), !0) : !1)) continue;
					if ((s = this.tokenizer.escape(e)) || (s = this.tokenizer.tag(e)) || (s = this.tokenizer.link(e))) {
						e = e.substring(s.raw.length), t.push(s);
						continue;
					}
					if (s = this.tokenizer.reflink(e, this.tokens.links)) {
						e = e.substring(s.raw.length);
						let u = t.at(-1);
						s.type === "text" && u?.type === "text" ? (u.raw += s.raw, u.text += s.text) : t.push(s);
						continue;
					}
					if ((s = this.tokenizer.emStrong(e, n, r)) || (s = this.tokenizer.codespan(e)) || (s = this.tokenizer.br(e)) || (s = this.tokenizer.del(e, n, r)) || (s = this.tokenizer.autolink(e)) || !this.state.inLink && (s = this.tokenizer.url(e))) {
						e = e.substring(s.raw.length), t.push(s);
						continue;
					}
					let l = e;
					if (this.options.extensions?.startInline) {
						let u = 1 / 0, c = e.slice(1), p;
						this.options.extensions.startInline.forEach((d) => {
							p = d.call({ lexer: this }, c), typeof p == "number" && p >= 0 && (u = Math.min(u, p));
						}), u < 1 / 0 && u >= 0 && (l = e.substring(0, u + 1));
					}
					if (s = this.tokenizer.inlineText(l)) {
						e = e.substring(s.raw.length), s.raw.slice(-1) !== "_" && (r = s.raw.slice(-1)), i = !0;
						let u = t.at(-1);
						u?.type === "text" ? (u.raw += s.raw, u.text += s.text) : t.push(s);
					} else if (e) {
						this.infiniteLoopError(e.charCodeAt(0));
						break;
					}
				}
				return t;
			}
			infiniteLoopError(e) {
				let t = "Infinite loop on byte: " + e;
				if (this.options.silent) console.error(t);
				else throw Error(t);
			}
		}, $ = class {
			options;
			parser;
			constructor(e) {
				this.options = e || y;
			}
			space(e) {
				return "";
			}
			code({ text: e, lang: t, escaped: n }) {
				let i = (t || "").match(x.notSpaceStart)?.[0], r = e ? e.replace(x.endingNewline, "") + "\n" : "";
				return i ? "<pre><code class=\"language-" + w(i) + "\">" + (n ? r : w(r, !0)) + "</code></pre>\n" : "<pre><code>" + (n ? r : w(r, !0)) + "</code></pre>\n";
			}
			blockquote({ tokens: e }) {
				return `<blockquote>
${this.parser.parse(e)}</blockquote>
`;
			}
			html({ text: e }) {
				return e;
			}
			def(e) {
				return "";
			}
			heading({ tokens: e, depth: t }) {
				return `<h${t}>${this.parser.parseInline(e)}</h${t}>
`;
			}
			hr(e) {
				return "<hr>\n";
			}
			list(e) {
				let t = e.ordered, n = e.start, i = "";
				for (let s = 0; s < e.items.length; s++) {
					let l = e.items[s];
					i += this.listitem(l);
				}
				let r = t ? "ol" : "ul", o = t && n !== 1 ? " start=\"" + n + "\"" : "";
				return "<" + r + o + ">\n" + i + "</" + r + ">\n";
			}
			listitem(e) {
				return `<li>${this.parser.parse(e.tokens)}</li>
`;
			}
			checkbox({ checked: e }) {
				return "<input " + (e ? "checked=\"\" " : "") + "disabled=\"\" type=\"checkbox\"> ";
			}
			paragraph({ tokens: e }) {
				return `<p>${this.parser.parseInline(e)}</p>
`;
			}
			table(e) {
				let t = "", n = "";
				for (let r = 0; r < e.header.length; r++) n += this.tablecell(e.header[r]);
				t += this.tablerow({ text: n });
				let i = "";
				for (let r = 0; r < e.rows.length; r++) {
					let o = e.rows[r];
					n = "";
					for (let s = 0; s < o.length; s++) n += this.tablecell(o[s]);
					i += this.tablerow({ text: n });
				}
				return i &&= `<tbody>${i}</tbody>`, "<table>\n<thead>\n" + t + "</thead>\n" + i + "</table>\n";
			}
			tablerow({ text: e }) {
				return `<tr>
${e}</tr>
`;
			}
			tablecell(e) {
				let t = this.parser.parseInline(e.tokens), n = e.header ? "th" : "td";
				return (e.align ? `<${n} align="${e.align}">` : `<${n}>`) + t + `</${n}>
`;
			}
			strong({ tokens: e }) {
				return `<strong>${this.parser.parseInline(e)}</strong>`;
			}
			em({ tokens: e }) {
				return `<em>${this.parser.parseInline(e)}</em>`;
			}
			codespan({ text: e }) {
				return `<code>${w(e, !0)}</code>`;
			}
			br(e) {
				return "<br>";
			}
			del({ tokens: e }) {
				return `<del>${this.parser.parseInline(e)}</del>`;
			}
			link({ href: e, title: t, text: n, tokens: i, autolink: r }) {
				let o = r ? w(n, !0) : this.parser.parseInline(i), s = ie(e);
				if (s === null) return o;
				e = w(s, r);
				let l = "<a href=\"" + e + "\"";
				return t && (l += " title=\"" + w(t) + "\""), l += ">" + o + "</a>", l;
			}
			image({ href: e, title: t, text: n, tokens: i }) {
				i && (n = this.parser.parseInline(i, this.parser.textRenderer));
				let r = ie(e);
				if (r === null) return w(n);
				e = r;
				let o = `<img src="${w(e)}" alt="${w(n)}"`;
				return t && (o += ` title="${w(t)}"`), o += ">", o;
			}
			text(e) {
				return "tokens" in e && e.tokens ? this.parser.parseInline(e.tokens) : "escaped" in e && e.escaped ? e.text : w(e.text);
			}
		}, z = class {
			strong({ text: e }) {
				return e;
			}
			em({ text: e }) {
				return e;
			}
			codespan({ text: e }) {
				return e;
			}
			del({ text: e }) {
				return e;
			}
			html({ text: e }) {
				return e;
			}
			text({ text: e }) {
				return e;
			}
			link({ text: e }) {
				return "" + e;
			}
			image({ text: e }) {
				return "" + e;
			}
			br() {
				return "";
			}
			checkbox({ raw: e }) {
				return e;
			}
		}, O = class a {
			options;
			renderer;
			textRenderer;
			constructor(e) {
				this.options = e || y, this.options.renderer = this.options.renderer || new $(), this.renderer = this.options.renderer, this.renderer.options = this.options, this.renderer.parser = this, this.textRenderer = new z();
			}
			static parse(e, t) {
				return new a(t).parse(e);
			}
			static parseInline(e, t) {
				return new a(t).parseInline(e);
			}
			parse(e) {
				this.renderer.parser = this;
				let t = "";
				for (let n = 0; n < e.length; n++) {
					let i = e[n];
					if (this.options.extensions?.renderers?.[i.type]) {
						let o = i, s = this.options.extensions.renderers[o.type].call({ parser: this }, o);
						if (s !== !1 || ![
							"space",
							"hr",
							"heading",
							"code",
							"table",
							"blockquote",
							"list",
							"checkbox",
							"html",
							"def",
							"paragraph",
							"text"
						].includes(o.type)) {
							t += s || "";
							continue;
						}
					}
					let r = i;
					switch (r.type) {
						case "space":
							t += this.renderer.space(r);
							break;
						case "hr":
							t += this.renderer.hr(r);
							break;
						case "heading":
							t += this.renderer.heading(r);
							break;
						case "code":
							t += this.renderer.code(r);
							break;
						case "table":
							t += this.renderer.table(r);
							break;
						case "blockquote":
							t += this.renderer.blockquote(r);
							break;
						case "list":
							t += this.renderer.list(r);
							break;
						case "checkbox":
							t += this.renderer.checkbox(r);
							break;
						case "html":
							t += this.renderer.html(r);
							break;
						case "def":
							t += this.renderer.def(r);
							break;
						case "paragraph":
							t += this.renderer.paragraph(r);
							break;
						case "text":
							t += this.renderer.text(r);
							break;
						default: {
							let o = "Token with \"" + r.type + "\" type was not found.";
							if (this.options.silent) return console.error(o), "";
							throw Error(o);
						}
					}
				}
				return t;
			}
			parseInline(e, t = this.renderer) {
				this.renderer.parser = this;
				let n = "";
				for (let i = 0; i < e.length; i++) {
					let r = e[i];
					if (this.options.extensions?.renderers?.[r.type]) {
						let s = this.options.extensions.renderers[r.type].call({ parser: this }, r);
						if (s !== !1 || ![
							"escape",
							"html",
							"link",
							"image",
							"checkbox",
							"strong",
							"em",
							"codespan",
							"br",
							"del",
							"text"
						].includes(r.type)) {
							n += s || "";
							continue;
						}
					}
					let o = r;
					switch (o.type) {
						case "escape":
							n += t.text(o);
							break;
						case "html":
							n += t.html(o);
							break;
						case "link":
							n += t.link(o);
							break;
						case "image":
							n += t.image(o);
							break;
						case "checkbox":
							n += t.checkbox(o);
							break;
						case "strong":
							n += t.strong(o);
							break;
						case "em":
							n += t.em(o);
							break;
						case "codespan":
							n += t.codespan(o);
							break;
						case "br":
							n += t.br(o);
							break;
						case "del":
							n += t.del(o);
							break;
						case "text":
							n += t.text(o);
							break;
						default: {
							let s = "Token with \"" + o.type + "\" type was not found.";
							if (this.options.silent) return console.error(s), "";
							throw Error(s);
						}
					}
				}
				return n;
			}
		}, L = class {
			options;
			block;
			constructor(e) {
				this.options = e || y;
			}
			static passThroughHooks = /* @__PURE__ */ new Set([
				"preprocess",
				"postprocess",
				"processAllTokens",
				"emStrongMask"
			]);
			static passThroughHooksRespectAsync = /* @__PURE__ */ new Set([
				"preprocess",
				"postprocess",
				"processAllTokens"
			]);
			preprocess(e) {
				return e;
			}
			postprocess(e) {
				return e;
			}
			processAllTokens(e) {
				return e;
			}
			emStrongMask(e) {
				return e;
			}
			provideLexer(e = this.block) {
				return e ? T.lex : T.lexInline;
			}
			provideParser(e = this.block) {
				return e ? O.parse : O.parseInline;
			}
		};
		function C(a, e) {
			if (Array.isArray(e)) for (let t = 0; t < e.length; t++) a.push(e[t]);
			else a.push(e);
		}
		var I = new class {
			defaults = B();
			options = this.setOptions;
			parse = this.parseMarkdown(!0);
			parseInline = this.parseMarkdown(!1);
			Parser = O;
			Renderer = $;
			TextRenderer = z;
			Lexer = T;
			Tokenizer = _;
			Hooks = L;
			constructor(...e) {
				this.use(...e);
			}
			walkTokens(e, t) {
				let n = [];
				for (let i of e) switch (C(n, t.call(this, i)), i.type) {
					case "table": {
						let r = i;
						for (let o of r.header) C(n, this.walkTokens(o.tokens, t));
						for (let o of r.rows) for (let s of o) C(n, this.walkTokens(s.tokens, t));
						break;
					}
					case "list": {
						let r = i;
						C(n, this.walkTokens(r.items, t));
						break;
					}
					default: {
						let r = i;
						this.defaults.extensions?.childTokens?.[r.type] ? this.defaults.extensions.childTokens[r.type].forEach((o) => {
							let s = r[o].flat(1 / 0);
							C(n, this.walkTokens(s, t));
						}) : r.tokens && C(n, this.walkTokens(r.tokens, t));
					}
				}
				return n;
			}
			use(...e) {
				let t = this.defaults.extensions || {
					renderers: {},
					childTokens: {}
				};
				return e.forEach((n) => {
					let i = { ...n };
					if (i.async = this.defaults.async || i.async || !1, n.extensions && (n.extensions.forEach((r) => {
						if (!r.name) throw Error("extension name required");
						if ("renderer" in r) {
							let o = t.renderers[r.name];
							o ? t.renderers[r.name] = function(...s) {
								let l = r.renderer.apply(this, s);
								return l === !1 && (l = o.apply(this, s)), l;
							} : t.renderers[r.name] = r.renderer;
						}
						if ("tokenizer" in r) {
							if (!r.level || r.level !== "block" && r.level !== "inline") throw Error("extension level must be 'block' or 'inline'");
							let o = t[r.level];
							o ? o.unshift(r.tokenizer) : t[r.level] = [r.tokenizer], r.start && (r.level === "block" ? t.startBlock ? t.startBlock.push(r.start) : t.startBlock = [r.start] : r.level === "inline" && (t.startInline ? t.startInline.push(r.start) : t.startInline = [r.start]));
						}
						"childTokens" in r && r.childTokens && (t.childTokens[r.name] = r.childTokens);
					}), i.extensions = t), n.renderer) {
						let r = this.defaults.renderer || new $(this.defaults);
						for (let o in n.renderer) {
							if (!(o in r)) throw Error(`renderer '${o}' does not exist`);
							if (["options", "parser"].includes(o)) continue;
							let s = o, l = n.renderer[s], u = r[s];
							r[s] = (...c) => {
								let p = l.apply(r, c);
								return p === !1 && (p = u.apply(r, c)), p || "";
							};
						}
						i.renderer = r;
					}
					if (n.tokenizer) {
						let r = this.defaults.tokenizer || new _(this.defaults);
						for (let o in n.tokenizer) {
							if (!(o in r)) throw Error(`tokenizer '${o}' does not exist`);
							if ([
								"options",
								"rules",
								"lexer"
							].includes(o)) continue;
							let s = o, l = n.tokenizer[s], u = r[s];
							r[s] = (...c) => {
								let p = l.apply(r, c);
								return p === !1 && (p = u.apply(r, c)), p;
							};
						}
						i.tokenizer = r;
					}
					if (n.hooks) {
						let r = this.defaults.hooks || new L();
						for (let o in n.hooks) {
							if (!(o in r)) throw Error(`hook '${o}' does not exist`);
							if (["options", "block"].includes(o)) continue;
							let s = o, l = n.hooks[s], u = r[s];
							r[s] = L.passThroughHooks.has(o) ? (c) => {
								if (this.defaults.async && L.passThroughHooksRespectAsync.has(o)) return (async () => {
									let d = await l.call(r, c);
									return u.call(r, d);
								})();
								let p = l.call(r, c);
								return u.call(r, p);
							} : (...c) => {
								if (this.defaults.async) return (async () => {
									let d = await l.apply(r, c);
									return d === !1 && (d = await u.apply(r, c)), d;
								})();
								let p = l.apply(r, c);
								return p === !1 && (p = u.apply(r, c)), p;
							};
						}
						i.hooks = r;
					}
					if (n.walkTokens) {
						let r = this.defaults.walkTokens, o = n.walkTokens;
						i.walkTokens = function(s) {
							let l = [];
							return l.push(o.call(this, s)), r && C(l, r.call(this, s)), l;
						};
					}
					this.defaults = {
						...this.defaults,
						...i
					};
				}), this;
			}
			setOptions(e) {
				return this.defaults = {
					...this.defaults,
					...e
				}, this;
			}
			lexer(e, t) {
				return T.lex(e, t ?? this.defaults);
			}
			parser(e, t) {
				return O.parse(e, t ?? this.defaults);
			}
			parseMarkdown(e) {
				return (n, i) => {
					let r = { ...i }, o = {
						...this.defaults,
						...r
					}, s = this.onError(!!o.silent, !!o.async);
					if (this.defaults.async === !0 && r.async === !1) return s(/* @__PURE__ */ Error("marked(): The async option was set to true by an extension. Remove async: false from the parse options object to return a Promise."));
					if (typeof n > "u" || n === null) return s(/* @__PURE__ */ Error("marked(): input parameter is undefined or null"));
					if (typeof n != "string") return s(/* @__PURE__ */ Error("marked(): input parameter is of type " + Object.prototype.toString.call(n) + ", string expected"));
					if (o.hooks && (o.hooks.options = o, o.hooks.block = e), o.async) return (async () => {
						let l = o.hooks ? await o.hooks.preprocess(n) : n, c = await (o.hooks ? await o.hooks.provideLexer(e) : e ? T.lex : T.lexInline)(l, o), p = o.hooks ? await o.hooks.processAllTokens(c) : c;
						o.walkTokens && await Promise.all(this.walkTokens(p, o.walkTokens));
						let g = await (o.hooks ? await o.hooks.provideParser(e) : e ? O.parse : O.parseInline)(p, o);
						return o.hooks ? await o.hooks.postprocess(g) : g;
					})().catch(s);
					try {
						o.hooks && (n = o.hooks.preprocess(n));
						let u = (o.hooks ? o.hooks.provideLexer(e) : e ? T.lex : T.lexInline)(n, o);
						o.hooks && (u = o.hooks.processAllTokens(u)), o.walkTokens && this.walkTokens(u, o.walkTokens);
						let p = (o.hooks ? o.hooks.provideParser(e) : e ? O.parse : O.parseInline)(u, o);
						return o.hooks && (p = o.hooks.postprocess(p)), p;
					} catch (l) {
						return s(l);
					}
				};
			}
			onError(e, t) {
				return (n) => {
					if (n.message += "\nPlease report this to https://github.com/markedjs/marked.", e) {
						let i = "<p>An error occurred:</p><pre>" + w(n.message + "", !0) + "</pre>";
						return t ? Promise.resolve(i) : i;
					}
					if (t) return Promise.reject(n);
					throw n;
				};
			}
		}();
		function f(a, e) {
			return I.parse(a, e);
		}
		f.options = f.setOptions = function(a) {
			return I.setOptions(a), f.defaults = I.defaults, V(f.defaults), f;
		}, f.getDefaults = B, f.defaults = y;
		function At(...a) {
			return I.use(...a), f.defaults = I.defaults, V(f.defaults), f;
		}
		f.use = At, f.walkTokens = function(a, e) {
			return I.walkTokens(a, e);
		}, f.parseInline = I.parseInline, f.Parser = O, f.parser = O.parse, f.Renderer = $, f.TextRenderer = z, f.Lexer = T, f.lexer = T.lex, f.Tokenizer = _, f.Hooks = L, f.parse = f, f.options, f.setOptions, f.walkTokens, f.parseInline, O.parse, T.lex;
		// src/core/issue-form.ts
		/**
		* Issue-form vocabulary the card excerpt recognizes.
		*
		* Issue forms from an issue tracker (and the zh templates this family's repositories use)
		* write the same section headings and empty-field placeholders on every issue.
		* The patterns are data about those forms, not UI copy, so they live in the
		* shared core rather than in a locale dictionary; the browser half imports them.
		*
		* @module @linxin666/dsh-client-ui-task-board/core/issue-form
		*/
		/** Section headings whose body is the issue's own summary (zh and en forms). */
		let SUMMARY_HEADING = /^(?:摘要|概要|概述|简介|描述|问题描述|问题|现象|summary|description|overview|problem|what happened)$/i, EMPTY_FIELD = /^(?:_?no response_?|n\/a|none|无|暂无)$/i, HEADING_COLON = /[:\uFF1A]\s*$/, tagId$2 = "task-board:src/client/board/task-markdown.module.css";
		if (typeof document < "u" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$2) + "]") === null) {
			let tag = document.createElement("style");
			tag.setAttribute("data-plugin-css", tagId$2), tag.textContent = ".C3HGWa_markdownRoot{color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;font-size:13px;line-height:1.55}.C3HGWa_markdownRoot>:first-child{margin-top:0}.C3HGWa_markdownRoot>:last-child{margin-bottom:0}.C3HGWa_paragraph{margin:0 0 8px;line-height:1.55}.C3HGWa_heading1,.C3HGWa_heading2,.C3HGWa_heading3,.C3HGWa_heading4,.C3HGWa_heading5,.C3HGWa_heading6{color:var(--dsw-alias-label-primary);margin:12px 0 6px;font-weight:600;line-height:1.35}.C3HGWa_heading1{font-size:16px;font-weight:700}.C3HGWa_heading2{font-size:16px;font-weight:600}.C3HGWa_heading3{font-size:13px;font-weight:600}.C3HGWa_heading4{color:var(--dsw-alias-label-secondary);font-size:13px;font-weight:600}.C3HGWa_heading5{color:var(--dsw-alias-label-secondary);font-size:13px;font-weight:500}.C3HGWa_heading6{color:var(--dsw-alias-label-tertiary);font-size:13px;font-weight:500}.C3HGWa_list{margin:0 0 8px;padding-left:20px}.C3HGWa_listItem{margin:2px 0}.C3HGWa_taskItem{align-items:baseline;gap:6px;margin-left:-18px;list-style-type:none;display:flex}.C3HGWa_taskCheckbox{cursor:default;vertical-align:middle;margin:0}.C3HGWa_codeBlock{font-size:12px;line-height:1.45;font-family:var(--dsw-font-markdown-code-block-small,monospace);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-markdown-code-block,#0000000d);border:1px solid var(--dsw-alias-border-l1,#0000001a);white-space:pre-wrap;overflow-wrap:anywhere;border-radius:6px;margin:8px 0;padding:8px 10px;overflow-x:auto}.C3HGWa_inlineCode{font-size:12px;font-family:var(--dsw-font-markdown-code-block-small,monospace);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-markdown-code-block,#0000000d);border:1px solid var(--dsw-alias-border-l1,#0000001a);border-radius:4px;padding:1px 4px}.C3HGWa_link{color:var(--dsw-alias-brand-primary,#3b82f6);text-underline-offset:2px;text-decoration:underline}.C3HGWa_link:hover{opacity:.85}.C3HGWa_imagePlaceholder{color:var(--dsw-alias-label-secondary,#666);background:var(--dsw-alias-bg-subtle,#0000000a);border:1px dashed var(--dsw-alias-border-l1,#00000026);border-radius:4px;padding:2px 6px;font-size:12px;display:inline-block}.C3HGWa_blockquote{border-left:3px solid var(--dsw-alias-border-l1,#ccc);color:var(--dsw-alias-label-secondary,#666);margin:8px 0;padding-left:10px}.C3HGWa_table{border-collapse:collapse;width:100%;margin:8px 0;font-size:12px}.C3HGWa_table th,.C3HGWa_table td{border:1px solid var(--dsw-alias-border-l1,#0000001a);text-align:left;padding:6px 8px}.C3HGWa_table th{background:var(--dsw-alias-bg-subtle,#00000008);font-weight:600}", document.head.appendChild(tag);
		}
		var task_markdown_module_default = {
			blockquote: "C3HGWa_blockquote",
			codeBlock: "C3HGWa_codeBlock",
			heading1: "C3HGWa_heading1",
			heading2: "C3HGWa_heading2",
			heading3: "C3HGWa_heading3",
			heading4: "C3HGWa_heading4",
			heading5: "C3HGWa_heading5",
			heading6: "C3HGWa_heading6",
			imagePlaceholder: "C3HGWa_imagePlaceholder",
			inlineCode: "C3HGWa_inlineCode",
			link: "C3HGWa_link",
			list: "C3HGWa_list",
			listItem: "C3HGWa_listItem",
			markdownRoot: "C3HGWa_markdownRoot",
			paragraph: "C3HGWa_paragraph",
			table: "C3HGWa_table",
			taskCheckbox: "C3HGWa_taskCheckbox",
			taskItem: "C3HGWa_taskItem"
		};
		// src/client/board/task-markdown.tsx
		function safeHref(value) {
			try {
				let url = new URL(value);
				return [
					"http:",
					"https:",
					"mailto:"
				].includes(url.protocol) ? url.href : void 0;
			} catch {
				return;
			}
		}
		function plain(tokens, separator = "") {
			return tokens.map((token) => {
				if (token.type === "html" || token.type === "def" || token.type === "hr") return "";
				if (token.type === "list") return token.items.map((item) => plain(item.tokens)).join(" ");
				if (token.type === "table") {
					let table = token;
					return [table.header, ...table.rows].map((row) => row.map((cell) => plain(cell.tokens)).join(" ")).join(" ");
				}
				return "tokens" in token && Array.isArray(token.tokens) ? plain(token.tokens) : "text" in token ? String(token.text) : " ";
			}).join(separator);
		}
		/** Readable summary without changing the task source or creating DOM HTML. */
		function markdownToPlainText(source) {
			return plain(T.lex(source, { gfm: !0 }), " ").replace(/\s+/g, " ").trim();
		}
		/**
		* Card excerpt: the plain text a reader can tell cards apart by.
		*
		* Issue-form bodies open with identical boilerplate (a duplicate-search
		* checkbox, a plugin field, an issue-type field), so the plain-text prefix of
		* every synced card read the same. The excerpt drops section headings, lists
		* made only of checkboxes, raw HTML, rules and empty-field placeholders; when a
		* summary-like section exists its body wins. A description that loses
		* everything to those rules falls back to its full plain text, so no card goes
		* blank. The stored description is never changed.
		* @param source - the task description (Markdown).
		*/
		function markdownExcerpt(source) {
			let blocks = [], summary = [], inSummary = !1;
			for (let token of T.lex(source, { gfm: !0 })) {
				if (token.type === "heading") {
					inSummary = SUMMARY_HEADING.test(plain([token]).replace(HEADING_COLON, "").trim());
					continue;
				}
				if (token.type === "space" || token.type === "html" || token.type === "hr" || token.type === "def" || token.type === "list" && token.items.every((item) => item.task)) continue;
				let text = plain([token], " ").replace(/\s+/g, " ").trim();
				text === "" || EMPTY_FIELD.test(text) || (inSummary ? summary : blocks).push(text);
			}
			let picked = (summary.length > 0 ? summary : blocks).join(" ").trim();
			return picked === "" ? markdownToPlainText(source) : picked;
		}
		function renderTokens(tokens) {
			return tokens.map((token, index) => {
				let children = "tokens" in token && Array.isArray(token.tokens) ? renderTokens(token.tokens) : "text" in token ? String(token.text) : null, node;
				switch (token.type) {
					case "space":
					case "def":
					case "html":
						node = null;
						break;
					case "heading":
						node = (0, react.createElement)(`h${token.depth}`, { className: task_markdown_module_default[`heading${token.depth}`] }, children);
						break;
					case "paragraph":
						node = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: task_markdown_module_default.paragraph,
							children
						});
						break;
					case "strong":
						node = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children });
						break;
					case "em":
						node = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("em", { children });
						break;
					case "del":
						node = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("del", { children });
						break;
					case "codespan":
						node = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", {
							className: task_markdown_module_default.inlineCode,
							children: token.text
						});
						break;
					case "code":
						node = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
							className: task_markdown_module_default.codeBlock,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: token.text })
						});
						break;
					case "br":
						node = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("br", {});
						break;
					case "hr":
						node = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("hr", {});
						break;
					case "blockquote":
						node = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("blockquote", {
							className: task_markdown_module_default.blockquote,
							children
						});
						break;
					case "link": {
						let href = safeHref(token.href);
						node = href ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
							className: task_markdown_module_default.link,
							href,
							target: "_blank",
							rel: "noopener noreferrer",
							children
						}) : children;
						break;
					}
					case "image":
						node = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: token.text });
						break;
					case "list": {
						let list = token, items = list.items.map((item, i) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
							className: task_markdown_module_default.listItem,
							children: [
								item.task && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									type: "checkbox",
									checked: item.checked === !0,
									disabled: !0,
									readOnly: !0
								}),
								" ",
								renderTokens(item.tokens)
							]
						}, i));
						node = list.ordered ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ol", {
							className: task_markdown_module_default.list,
							start: list.start || 1,
							children: items
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
							className: task_markdown_module_default.list,
							children: items
						});
						break;
					}
					case "table": {
						let table = token;
						node = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							style: { overflowX: "auto" },
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("table", {
								className: task_markdown_module_default.table,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("tr", { children: table.header.map((cell, i) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", { children: renderTokens(cell.tokens) }, i)) }) }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("tbody", { children: table.rows.map((row, i) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("tr", { children: row.map((cell, j) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", { children: renderTokens(cell.tokens) }, j)) }, i)) })]
							})
						});
						break;
					}
					default: node = children;
				}
				return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(react.Fragment, { children: node }, index);
			});
		}
		/** Markdown rendered as React nodes: raw HTML and automatic image loads are disabled. */
		function TaskMarkdown({ source }) {
			let content = (0, react.useMemo)(() => renderTokens(T.lex(source, { gfm: !0 })), [source]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: task_markdown_module_default.markdownRoot,
				children: content
			});
		}
		// src/client/board/TaskCard.tsx
		/**
		* Task card: the board's column item. The stretched open control opens the
		* task detail — it never executes anything directly (detail holds the Run
		* button).
		*
		* The card is an `article` with one stretched `button` rather than a button
		* itself: interactive content inside a button is invalid HTML, and the card
		* carries its own quick actions (open the execution session, a provider's
		* link such as the tracker issue). The article owns the pointer click and
		* ignores clicks that land on a quick action; the stretched open button is the
		* keyboard and accessibility target, and its click bubbles into the same
		* handler, so the detail opens exactly once either way.
		*
		* Memoized: the card re-renders only when its own task record changes, so a
		* status/filter update on one card (or scrolling) never re-renders every
		* card on the board. The per-card callbacks are built with a stable task
		* reference by the board, so the memo boundary is effective.
		*/
		/**
		* Built formatters, keyed by time zone ('' = the browser's own). Constructing
		* an Intl.DateTimeFormat is orders of magnitude more expensive than formatting
		* with one, and the board renders dozens of timestamps per SSE frame; the
		* cached formatter keeps that cost off the render path.
		*/
		let HOST_TIMESTAMP_FORMATS = /* @__PURE__ */ new Map();
		function hostTimestampFormat(timeZone) {
			let key = timeZone ?? "", cached = HOST_TIMESTAMP_FORMATS.get(key);
			if (cached !== void 0) return cached;
			let format = new Intl.DateTimeFormat(void 0, {
				dateStyle: "medium",
				timeStyle: "medium",
				...timeZone === void 0 ? {} : { timeZone }
			});
			return HOST_TIMESTAMP_FORMATS.set(key, format), format;
		}
		/** Compact relative/absolute time label. */
		function formatHostTimestamp(ms, timeZone) {
			try {
				return hostTimestampFormat(timeZone).format(new Date(ms));
			} catch {
				return new Date(ms).toISOString();
			}
		}
		function formatTime(ms, timeZone) {
			let date = new Date(ms), minutes = Math.floor((Date.now() - ms) / 6e4);
			return minutes < 1 ? t("time.justNow") : minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : timeZone === void 0 ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}` : formatHostTimestamp(ms, timeZone);
		}
		/** Cached YYYY-MM-DD formatters, keyed by time zone ('' = the browser's own). */
		let CARD_DATE_FORMATS = /* @__PURE__ */ new Map();
		/**
		* Card time label: relative within a day, otherwise the calendar date read in
		* the Host time zone (the same zone the tooltip and the detail view use), so a
		* card never shows a browser-local date beside a Host-zone tooltip.
		* @param ms - the instant.
		* @param timeZone - Host IANA zone; absent uses the browser zone.
		* @param now - the current instant.
		*/
		function formatCardTime(ms, timeZone, now = Date.now()) {
			let minutes = Math.floor((now - ms) / 6e4);
			if (minutes < 1) return t("time.justNow");
			if (minutes < 60) return `${minutes}m`;
			if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
			let key = timeZone ?? "";
			try {
				let format = CARD_DATE_FORMATS.get(key);
				return format === void 0 && (format = new Intl.DateTimeFormat("en-CA", {
					year: "numeric",
					month: "2-digit",
					day: "2-digit",
					...timeZone === void 0 ? {} : { timeZone }
				}), CARD_DATE_FORMATS.set(key, format)), format.format(new Date(ms));
			} catch {
				return new Date(ms).toISOString().slice(0, 10);
			}
		}
		function TaskCardInner({ task, pending, timeZone, onClick, onOpenSession, compact = !1, subtaskCount = 0, isSubtask = !1, subtasksDone = 0, subtasksRunning = 0, subtasksFailed = 0 }) {
			let { cardDecoration } = useTaskBoardSeats(), runs = task.executions.length, summary = (0, react.useMemo)(() => markdownToPlainText(task.title) || task.title, [task.title]), title = (0, react.useMemo)(() => splitTitleKind(summary), [summary]), excerpt = (0, react.useMemo)(() => compact ? "" : markdownExcerpt(task.description), [task.description, compact]), archived = task.archivedAt !== void 0, busy = hasOpenExecution(task), isDraggable = !archived && !busy && !pending, outcome = cardOutcome(task, archived), latest = outcome.latest, runningKey = verificationRunningKey(latest?.verification), timeline = cardTimeline(task, archived), resultText = latest?.result === void 0 ? "" : t(RESULT_KEY[latest.result]), sessionId = latest?.sessionId, tagNames = (task.tags ?? []).map((tag) => tag.name), ariaLabel = [
				title.kind === void 0 ? summary : `${title.kind}: ${title.text}`,
				!archived && pending ? t("board.pending") : "",
				!archived && busy ? t(runningKey ?? "detail.result.running") : "",
				!archived && !busy && resultText !== "" ? resultText : "",
				outcome.declared ? t("card.declared") : "",
				subtasksFailed > 0 ? t("card.subtasksFailed", { count: String(subtasksFailed) }) : "",
				tagNames.length > 0 ? t("card.tagsLabel", { tags: tagNames.join(", ") }) : ""
			].filter(Boolean).join(" · "), tooltip = [
				summary,
				t(timeline.key, { time: formatHostTimestamp(timeline.at, timeZone) }),
				outcome.declared ? t("card.declaredHint") : ""
			].filter(Boolean).join("\n"), runningLabel = !archived && latest !== void 0 && executionLabel(latest) === "running" ? runningKey === void 0 ? latest.ownResult === void 0 ? t("detail.result.running") : t("detail.subtasks.waiting") : t(runningKey) : "", settledResult = archived ? void 0 : latest?.result, resultPrefix = settledResult === void 0 && !busy && resultText !== "" ? `${resultText} · ` : "", runLine = latest === void 0 ? void 0 : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				className: board_module_default.cardRun,
				"data-dsh-part": "card-run",
				"data-result": settledResult,
				"data-declared": outcome.declared || void 0,
				title: outcome.declared ? t("card.declaredHint") : void 0,
				children: [settledResult !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: board_module_default.cardResult,
					"data-result": settledResult,
					children: resultText
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
					className: board_module_default.cardRuns,
					children: [
						resultPrefix,
						runs,
						" ",
						t("board.runs"),
						outcome.declared ? ` · ${t("card.declared")}` : ""
					]
				})]
			}), sessionMark = sessionId !== void 0 && (onOpenSession === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				className: board_module_default.cardSession,
				title: sessionId,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconSession, { size: 12 })
			}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				className: `${board_module_default.cardSession} ${board_module_default.cardAction}`,
				"data-dsh-part": "card-session",
				title: t("card.openSession"),
				"aria-label": t("card.openSession"),
				onClick: () => {
					onOpenSession(sessionId);
				},
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconSession, { size: 14 })
			})), decoration = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				className: board_module_default.cardDecoration,
				children: cardDecoration({ task })
			}), timeLabel = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				className: board_module_default.cardTime,
				"data-dsh-part": "card-time",
				children: t(timeline.key, { time: formatCardTime(timeline.at, timeZone) })
			}), kindBadge = title.kind !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				className: board_module_default.cardKind,
				"data-dsh-part": "card-kind",
				children: title.kind
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("article", {
				className: board_module_default.card,
				"data-status": archived ? "archived" : task.status,
				"data-tone": outcome.tone,
				"data-compact": compact || void 0,
				"data-dsh-part": "card",
				"data-pending": pending || void 0,
				draggable: isDraggable,
				onDragStart: isDraggable ? (event) => {
					event.dataTransfer.setData("text/plain", task.id), event.dataTransfer.effectAllowed = "move";
				} : void 0,
				title: tooltip,
				onClick: (event) => {
					event.target.closest("a, button:not([data-dsh-part=\"card-open\"])") === null && onClick();
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: board_module_default.cardOpen,
						"data-dsh-part": "card-open",
						"aria-label": ariaLabel
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: board_module_default.cardTitleRow,
						children: [kindBadge, /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.cardTitle,
							"data-dsh-part": "card-title",
							children: title.text
						})]
					}),
					compact ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: board_module_default.cardMeta,
						children: [
							decoration,
							timeLabel,
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: board_module_default.cardSpinnerSlot,
								"aria-hidden": "true",
								children: !archived && (busy || pending) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: board_module_default.cardSpinner })
							})
						]
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
						task.tags !== void 0 && task.tags.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.cardTags,
							children: task.tags.map((tag) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: board_module_default.cardTag,
								"data-tag-tone": tagTone(tag.name),
								"data-dsh-part": "tag-badge",
								"data-tag-hint": tag.promptPrefix === void 0 ? void 0 : tag.promptPrefix,
								title: tag.promptPrefix === void 0 ? tag.name : tag.promptPrefix,
								children: tag.name
							}, tag.name))
						}),
						excerpt !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.cardExcerpt,
							"data-dsh-part": "card-excerpt",
							children: excerpt
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: board_module_default.cardMeta,
							children: [
								decoration,
								isSubtask && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.cardSubtask,
									"data-dsh-part": "subtask-badge",
									children: t("card.subtask")
								}),
								subtaskCount > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: board_module_default.cardSubtask,
									"data-dsh-part": "subtask-count",
									"data-tone": subtasksFailed > 0 ? "failed" : subtasksRunning > 0 ? "running" : subtasksDone === subtaskCount ? "done" : void 0,
									title: t("card.subtasksBreakdown", {
										total: String(subtaskCount),
										done: String(subtasksDone),
										running: String(subtasksRunning),
										failed: String(subtasksFailed)
									}),
									children: [
										t("card.subtasks", { count: String(subtaskCount) }),
										subtasksFailed > 0 ? " · " + t("card.subtasksFailed", { count: String(subtasksFailed) }) : "",
										subtasksFailed === 0 && subtasksRunning > 0 ? " · " + t("card.subtasksRunning", { count: String(subtasksRunning) }) : ""
									]
								}),
								timeLabel,
								task.freeze !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.cardSchedule,
									title: task.freeze.goal,
									children: t("card.frozen")
								}),
								!archived && task.schedule?.enabled === !0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: board_module_default.cardSchedule,
									title: task.schedule.nextRunAt === void 0 ? t(task.schedule.mode === "once" ? "card.scheduledOnce" : "card.scheduled") : `${t(task.schedule.mode === "once" ? "card.scheduledOnce" : "card.scheduled")} · ${formatHostTimestamp(task.schedule.nextRunAt, timeZone)}`,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconClock, { size: 12 }), t(task.schedule.mode === "once" ? "card.scheduledOnce" : "card.scheduled")]
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: board_module_default.cardStatus,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
								className: board_module_default.cardStatusText,
								children: [
									!archived && pending && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										className: board_module_default.cardRunningLabel,
										children: [t("board.pending"), "…"]
									}),
									runningLabel !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										className: board_module_default.cardRunningLabel,
										children: [runningLabel, "…"]
									}),
									runLine
								]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
								className: board_module_default.cardStatusTrail,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.cardSpinnerSlot,
									"aria-hidden": "true",
									children: !archived && (busy || pending) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: board_module_default.cardSpinner })
								}), sessionMark]
							})]
						})
					] })
				]
			});
		}
		/** Memoized card: re-renders only when the card's own task record changes. */
		let TaskCard = (0, react.memo)(TaskCardInner), PARSE_MODEL_KEY = "dsh-task-board.parse-model";
		/** The nearest browser storage, or undefined when the global itself throws. */
		function defaultStorage() {
			try {
				return globalThis.localStorage;
			} catch {
				return;
			}
		}
		/** The remembered parse model; '' means the Host default (or no preference). */
		function readParseModelPreference(storage = defaultStorage()) {
			try {
				return storage?.getItem(PARSE_MODEL_KEY) ?? "";
			} catch {
				return "";
			}
		}
		/** Remember the picked parse model; '' records the Host-default choice. */
		function writeParseModelPreference(model, storage = defaultStorage()) {
			try {
				storage?.setItem(PARSE_MODEL_KEY, model);
			} catch {}
		}
		// src/client/board/preset-label.ts
		/** Built-in preset id -> display-name key (display sugar only). */
		let BUILTIN_PRESET_LABELS = {
			standard: "preset.builtin.standard",
			ptc: "preset.builtin.ptc",
			minimal: "preset.builtin.minimal",
			cordis: "preset.builtin.cordis"
		};
		/** Whether one roster row is a shipped built-in preset. */
		function isBuiltinPreset(id) {
			return BUILTIN_PRESET_LABELS[id] !== void 0;
		}
		/** Display label of one preset row: built-in label, roster name, or raw id. */
		function presetLabel(preset) {
			let builtin = BUILTIN_PRESET_LABELS[preset.id];
			return builtin !== void 0 && (preset.name ?? "").trim() === "" ? t(builtin) : preset.name ?? preset.id;
		}
		/**
		* Label of the empty ("inherit") choice: names the preset a run actually lands
		* on when the card pins nothing, which is the deployment default the roster
		* marks with `isDefault`.
		*/
		function inheritPresetLabel(presets) {
			let fallback = presets.find((preset) => preset.isDefault);
			return fallback === void 0 ? t("exec.mode.inherit") : t("exec.mode.inheritWith", { preset: presetLabel(fallback) });
		}
		/**
		* The picker rows of one roster, split into the built-in and the user presets.
		* Both pickers render these rows — the create dialog's mode select and the
		* settings card's default-preset field — so their wording and their
		* unavailable rows cannot drift apart.
		* @param presets - the roster options.
		* @returns one row list per group, in roster order.
		*/
		function presetChoiceRows(presets) {
			let row = (preset) => ({
				id: preset.id,
				label: presetLabel(preset) + (preset.isDefault ? t("exec.mode.defaultSuffix") : "") + (preset.broken === void 0 ? "" : t("exec.mode.brokenSuffix")),
				disabled: preset.broken !== void 0
			});
			return {
				builtin: presets.filter((preset) => isBuiltinPreset(preset.id)).map(row),
				custom: presets.filter((preset) => !isBuiltinPreset(preset.id)).map(row)
			};
		}
		// src/client/board/ReasoningEffortField.tsx
		/** The controlled reasoning-effort picker. */
		function ReasoningEffortField({ models, modelId, value, pending, onChange }) {
			let efforts = reasoningEffortsFor(models, modelId), unlisted = value !== "" && !efforts.includes(value);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
				className: board_module_default.field,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: board_module_default.fieldLabel,
					children: t("exec.reasoning")
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
					className: board_module_default.select,
					value,
					disabled: pending || !reasoningPickerEnabled(models, modelId),
					onChange: (event) => {
						onChange(event.target.value);
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
							value: "",
							children: t("exec.reasoning.inherit")
						}),
						unlisted && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
							value,
							disabled: !0,
							children: [value, t("exec.reasoning.unknown")]
						}),
						efforts.map((effort) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
							value: effort,
							children: effort
						}, effort))
					]
				})]
			}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
				className: board_module_default.detailText,
				children: t(reasoningHintKey(models, modelId))
			})] });
		}
		// src/client/board/NewTaskModal.tsx
		/**
		* New-task modal: title + description + the prompt that execution will send.
		* Creates through the Host and closes only after the Host confirms it.
		*/
		/**
		* Mark one staged attachment row: the upload state and the failure reason.
		*/
		function markStaged$1(selection, id, patch) {
			return {
				...selection,
				staged: selection.staged.map((staged) => staged.id === id ? {
					...staged,
					...patch
				} : staged)
			};
		}
		/** New-task form overlay. */
		function NewTaskModal({ controller, onClose, initialTask, defaultWorkspaceId, onDuplicateSuccess, parentTask, phase }) {
			let isDuplicate = initialTask !== void 0, [title, setTitle] = (0, react.useState)(initialTask?.title ?? ""), [description, setDescription] = (0, react.useState)(initialTask?.description ?? ""), [prompt, setPrompt] = (0, react.useState)(initialTask?.prompt ?? ""), [seed] = (0, react.useState)(() => {
				let source = parentTask === void 0 ? initialTask === void 0 ? void 0 : {
					kind: "duplicate",
					task: initialTask
				} : {
					kind: "parent",
					task: parentTask
				};
				return resolveCardTargets(controller.getSnapshot().host?.cardDefaults, source);
			}), [workspaceId, setWorkspaceId] = (0, react.useState)(initialTask?.workspaceId ?? parentTask?.workspaceId ?? defaultWorkspaceId ?? ""), [mode, setMode] = (0, react.useState)(seed.mode), [permission, setPermission] = (0, react.useState)(seed.permission), [model, setModel] = (0, react.useState)(seed.model), [reasoningEffort, setReasoningEffort] = (0, react.useState)(seed.reasoningEffort), inheritedPermission = parentTask === void 0 ? void 0 : effectiveTaskPermission(parentTask), [reuseSession, setReuseSession] = (0, react.useState)(initialTask?.reuseSession ?? !1), [goalRun, setGoalRun] = (0, react.useState)(initialTask?.goalRun ?? !1), [skipVerification, setSkipVerification] = (0, react.useState)(initialTask?.skipVerification ?? !1), [scheduleEnabled, setScheduleEnabled] = (0, react.useState)(initialTask?.schedule?.enabled ?? !1), [scheduleMode, setScheduleMode] = (0, react.useState)(initialTask?.schedule?.mode ?? "cron"), [scheduleCron, setScheduleCron] = (0, react.useState)(initialTask?.schedule?.cron ?? ""), [scheduleAt, setScheduleAt] = (0, react.useState)(() => initialTask?.schedule?.mode === "once" && initialTask.schedule.at !== void 0 ? zonedInputValue(initialTask.schedule.at, initialTask.schedule.timeZone) : defaultZonedInputValue(Date.now(), initialTask?.schedule?.timeZone)), [scheduleMaxRunsChoice, setScheduleMaxRunsChoice] = (0, react.useState)(() => runCapOption(initialTask?.schedule?.maxRuns)), [scheduleMaxRunsText, setScheduleMaxRunsText] = (0, react.useState)(initialTask?.schedule?.maxRuns === void 0 ? "" : String(initialTask.schedule.maxRuns)), [scheduleZone, setScheduleZone] = (0, react.useState)(initialTask?.schedule?.timeZone ?? ""), [scheduleError, setScheduleError] = (0, react.useState)(void 0), [freezeText, setFreezeText] = (0, react.useState)(""), [freezeError, setFreezeError] = (0, react.useState)(void 0), [handoverText, setHandoverText] = (0, react.useState)(initialTask?.handover?.references === void 0 ? "" : initialTask.handover.references.join("\n")), [tags, setTags] = (0, react.useState)(initialTask?.tags ?? []), [attachments, setAttachments] = (0, react.useState)({
				persisted: initialTask?.attachments ?? [],
				staged: []
			}), [attachmentError, setAttachmentError] = (0, react.useState)(void 0), [archiveOriginal, setArchiveOriginal] = (0, react.useState)(!0), [error, setError] = (0, react.useState)(void 0), [pending, setPending] = (0, react.useState)(!1), [options, setOptions] = (0, react.useState)(controller.getSnapshot().executionOptions), [goalRunEnabled, setGoalRunEnabled] = (0, react.useState)(controller.getSnapshot().host?.goalRunEnabled === !0), [canParse] = (0, react.useState)(controller.getSnapshot().canParseTask === !0), [parseText, setParseText] = (0, react.useState)(""), [parseModel, setParseModel] = (0, react.useState)(() => readParseModelPreference()), [parsePending, setParsePending] = (0, react.useState)(!1), [parseError, setParseError] = (0, react.useState)(void 0), parseAbort = (0, react.useRef)(void 0), models = options.models ?? [], workspaceKnown = workspaceId === "" || options.workspaces.some((item) => item.workspaceId === workspaceId), modeKnown = mode === "" || options.presets.some((item) => item.id === mode), modelKnown = model === "" || models.some((item) => item.id === model);
			(0, react.useEffect)(() => controller.subscribe(() => {
				let snapshot = controller.getSnapshot();
				setOptions(snapshot.executionOptions), setGoalRunEnabled(snapshot.host?.goalRunEnabled === !0);
			}), [controller]), (0, react.useEffect)(() => {
				parseModel !== "" && models.length !== 0 && (models.some((option) => option.id === parseModel) || (setParseModel(""), writeParseModelPreference("")));
			}, [parseModel, options.models]);
			let runParse = async () => {
				let text = parseText.trim();
				if (text === "") {
					setParseError(t("new.aiParseEmpty"));
					return;
				}
				let abort = new AbortController();
				parseAbort.current = abort, setParsePending(!0), setParseError(void 0);
				try {
					let draft = await controller.parseTaskDraft({
						text,
						...parseModel === "" ? {} : { model: parseModel }
					}, abort.signal);
					setTitle(draft.title), setDescription(draft.description), setPrompt(draft.prompt);
				} catch (parseFailure) {
					abort.signal.aborted || setParseError(parseFailure instanceof Error ? parseFailure.message : String(parseFailure));
				} finally {
					parseAbort.current = void 0, setParsePending(!1);
				}
			}, submit = async (runAfterCreate) => {
				if (scheduleEnabled) {
					if (scheduleMode === "once") {
						let at = parseZonedInput(scheduleAt, scheduleZone === "" ? hostTimeZone : scheduleZone);
						if (at === void 0 || at <= Date.now()) {
							setScheduleError(t("detail.schedule.atInvalid"));
							return;
						}
					} else {
						let cron = scheduleCron.trim();
						if (cron === "" || !isValidCron(cron)) {
							setScheduleError(t("detail.schedule.invalid"));
							return;
						}
						if (scheduleMaxRunsChoice === "custom") {
							let cap = Number(scheduleMaxRunsText.trim());
							if (scheduleMaxRunsText.trim() === "" || !Number.isInteger(cap) || cap < 1) {
								setScheduleError(t("detail.schedule.maxRunsInvalid"));
								return;
							}
						}
					}
				}
				let freeze;
				if (freezeText.trim() !== "") {
					let parsed = parseFreezeRequest(freezeText);
					if (!parsed.ok) {
						setFreezeError(parsed.error.message);
						return;
					}
					freeze = {
						...parsed.snapshot,
						...parsed.warnings.includes("redacted") ? { redacted: !0 } : {}
					};
				}
				let references = handoverText.split("\n").map((line) => line.trim()).filter((line) => line !== ""), handover = references.length === 0 ? void 0 : {
					references,
					workspaceId: workspaceId === "" ? void 0 : workspaceId,
					mode: mode === "" ? void 0 : mode,
					permission: permission === "" ? void 0 : permission
				}, tagList = cleanTags(tags);
				setPending(!0);
				let uploaded = [];
				for (let staged of attachments.staged) {
					setAttachments((current) => markStaged$1(current, staged.id, {
						pending: !0,
						error: void 0
					}));
					try {
						let attachment = await controller.uploadAttachment(staged.file, staged.kind);
						if (attachment === void 0) throw Error(t("new.attachments.unavailable"));
						uploaded.push(attachment);
					} catch (uploadError) {
						let message = uploadError instanceof Error ? uploadError.message : String(uploadError);
						setAttachments((current) => markStaged$1(current, staged.id, {
							pending: !1,
							error: message
						})), setPending(!1), setError(message);
						return;
					}
				}
				let task = await controller.createTaskConfirmed({
					title,
					description,
					prompt,
					...parentTask === void 0 ? {} : { parentId: parentTask.id },
					freeze,
					handover,
					...workspaceId === "" ? {} : { workspaceId },
					...mode === "" ? {} : { mode },
					...permission === "" ? {} : { permission },
					...model === "" ? {} : { model },
					...reasoningEffort === "" ? {} : { reasoningEffort },
					...reuseSession ? { reuseSession: !0 } : {},
					...goalRun ? { goalRun: !0 } : {},
					...skipVerification ? { skipVerification: !0 } : {},
					...tagList.length > 0 ? { tags: tagList } : {},
					...attachments.persisted.length + uploaded.length > 0 ? { attachments: dedupeAttachments([...attachments.persisted, ...uploaded]) } : {},
					schedule: scheduleEnabled ? scheduleMode === "once" ? {
						enabled: !0,
						mode: "once",
						at: parseZonedInput(scheduleAt, scheduleZone === "" ? hostTimeZone : scheduleZone),
						...scheduleZone === "" ? {} : { timeZone: scheduleZone }
					} : {
						enabled: !0,
						mode: "cron",
						cron: scheduleCron.trim(),
						...scheduleMaxRunsChoice === "unlimited" ? {} : { maxRuns: Number(scheduleMaxRunsChoice === "custom" ? scheduleMaxRunsText.trim() : scheduleMaxRunsChoice) },
						...scheduleZone === "" ? {} : { timeZone: scheduleZone }
					} : void 0
				});
				task === void 0 ? (setPending(!1), setError(controller.getSnapshot().transportError ?? t("new.required"))) : (isDuplicate && archiveOriginal && initialTask !== void 0 && (onDuplicateSuccess === void 0 ? await controller.archiveTask(initialTask.id) : await onDuplicateSuccess(initialTask.id)), runAfterCreate && (await controller.runTask(task.id) || controller.openTask(task.id)), onClose());
			}, hostTimeZone = controller.getSnapshot().host?.scheduler.timeZone, scheduleTimeZone = scheduleZone === "" ? hostTimeZone : scheduleZone, scheduleNextRun = scheduleEnabled ? scheduleMode === "once" ? parseZonedInput(scheduleAt, scheduleTimeZone) : scheduleCron.trim() !== "" && isValidCron(scheduleCron) ? nextRunAtMs(scheduleCron, Date.now(), scheduleTimeZone) : void 0 : void 0, modalTitle = t(parentTask === void 0 ? isDuplicate ? "new.duplicateTitle" : "board.new" : "new.subtaskTitle"), presetRows = presetChoiceRows(options.presets), inheritLabel = inheritPresetLabel(options.presets), selectedPreset = options.presets.find((preset) => preset.id === mode), modeLabel = mode === "" ? inheritLabel : selectedPreset === void 0 ? mode : presetLabel(selectedPreset), workspaceLabel = workspaceId === "" ? t("exec.workspace.recent") : options.workspaces.find((item) => item.workspaceId === workspaceId)?.title ?? workspaceId, permissionLabel = permission === "" ? inheritedPermission === void 0 ? t("exec.permission.default") : t("exec.permission.inheritParent", { permission: t(`exec.permission.${inheritedPermission}`) }) : t(`exec.permission.${permission}`), modelLabel = model === "" ? t("exec.model.default") : modelDisplayLabel(models.find((item) => item.id === model) ?? { id: model }), modelSummary = reasoningEffort === "" ? modelLabel : `${modelLabel} · ${reasoningEffort}`, executionSummary = [
				workspaceLabel,
				modeLabel,
				permissionLabel,
				...model === "" ? [] : [modelSummary]
			].join(" · "), attachmentCount = attachments.persisted.length + attachments.staged.length, attachmentSummary = attachmentCount === 0 ? t("new.summary.none") : t("new.summary.attachmentCount", { count: String(attachmentCount) }), tagCount = cleanTags(tags).length, labelsSummary = tagCount === 0 ? t("new.summary.none") : t("new.summary.labelCount", { count: String(tagCount) }), runSummary = [t(goalRun && goalRunEnabled ? "new.summary.multiRound" : "new.summary.singleRound"), ...reuseSession ? [t("exec.reuseSession")] : []].join(" · "), handoverSummary = freezeText.trim() !== "" || handoverText.trim() !== "" ? t("new.summary.filled") : t("new.summary.none"), scheduleSummary = scheduleEnabled ? scheduleMode === "once" ? `${t("detail.schedule.mode.once")} · ${scheduleAt.replace("T", " ")}` : scheduleCron.trim() === "" ? t("new.summary.none") : [scheduleCron.trim(), ...scheduleMaxRunsChoice === "unlimited" ? [] : [t("detail.schedule.maxRunsValue", { count: scheduleMaxRunsChoice === "custom" ? scheduleMaxRunsText : scheduleMaxRunsChoice })]].join(" · ") : t("new.summary.scheduleOff"), parseSummary = parseText.trim() === "" ? t("new.summary.none") : t("new.summary.filled");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(ModalShell, {
				ariaLabel: modalTitle,
				title: modalTitle,
				error,
				pending,
				submitLabel: t("new.submit"),
				onSubmit: () => {
					submit(!1);
				},
				onClose,
				phase,
				secondaryAction: {
					label: t("new.createAndRun"),
					onSubmit: () => {
						submit(!0);
					}
				},
				children: [
					canParse && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CollapsibleSection, {
						title: t("new.section.parse"),
						summary: parseSummary,
						forceOpen: parseError !== void 0,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							className: board_module_default.aiParse,
							"data-dsh-part": "ai-parse",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.fieldLabel,
									children: t("new.aiParse")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: board_module_default.fieldHint,
									children: t("new.aiParseHint")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
									className: board_module_default.input,
									rows: 3,
									value: parseText,
									placeholder: t("new.aiParsePlaceholder"),
									spellCheck: !1,
									onChange: (event) => {
										setParseText(event.target.value), setParseError(void 0);
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: board_module_default.aiParseRow,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
										className: board_module_default.select,
										value: parseModel,
										"aria-label": t("new.aiParseModel"),
										onChange: (event) => {
											setParseModel(event.target.value), writeParseModelPreference(event.target.value);
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: "",
											children: t("exec.model.default")
										}), models.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: option.id,
											children: modelDisplayLabel(option)
										}, option.id))]
									}), parsePending ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: board_module_default.ghostButton,
										onClick: () => {
											parseAbort.current?.abort();
										},
										children: t("new.aiParseCancel")
									}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: board_module_default.ghostButton,
										disabled: parseText.trim() === "",
										onClick: () => {
											runParse();
										},
										children: t("new.aiParseRun")
									})]
								}),
								parseError !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: board_module_default.formError,
									children: parseError
								})
							]
						})
					}),
					parentTask !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(react_jsx_runtime.Fragment, { children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: board_module_default.detailText,
						"data-dsh-part": "subtask-inherit",
						children: [
							t("detail.parent"),
							": ",
							parentTask.title,
							" · ",
							t("new.subtaskInherit")
						]
					}) }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(CollapsibleSection, {
						title: t("new.section.content"),
						defaultOpen: !0,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(TaskContentFields, {
							title,
							description,
							prompt,
							onTitleChange: (value) => {
								setTitle(value), setError(void 0);
							},
							onDescriptionChange: setDescription,
							onPromptChange: setPrompt
						}), isDuplicate && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
							className: board_module_default.scheduleToggle,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								type: "checkbox",
								checked: archiveOriginal,
								onChange: (event) => {
									setArchiveOriginal(event.target.checked);
								}
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("new.archiveOriginal") })]
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CollapsibleSection, {
						title: t("new.section.labels"),
						summary: labelsSummary,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TaskTagFields, {
							tags,
							knownTags: collectKnownTags(controller.getSnapshot().tasks),
							onChange: setTags
						})
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(CollapsibleSection, {
						title: t("new.section.attachments"),
						summary: attachmentSummary,
						forceOpen: attachmentError !== void 0,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(AttachmentField, {
							selection: attachments,
							onChange: setAttachments,
							limits: controller.getSnapshot().host?.attachmentLimits,
							disabled: pending,
							onError: (message) => {
								setAttachmentError(message);
							}
						}), attachmentError !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: board_module_default.formError,
							children: attachmentError
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(CollapsibleSection, {
						title: t("new.section.execution"),
						summary: executionSummary,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.field,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.fieldLabel,
									children: t("new.workspace")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
									className: board_module_default.select,
									value: workspaceId,
									onChange: (event) => {
										setWorkspaceId(event.target.value);
									},
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: "",
											children: t("exec.workspace.recent")
										}),
										!workspaceKnown && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
											value: workspaceId,
											children: [workspaceId, t("exec.mode.removed")]
										}),
										options.workspaces.map((workspace) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: workspace.workspaceId,
											children: workspace.title
										}, workspace.workspaceId))
									]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.field,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.fieldLabel,
									children: t("new.agentPreset")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
									className: board_module_default.select,
									value: mode,
									onChange: (event) => {
										setMode(event.target.value);
									},
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: "",
											children: inheritLabel
										}),
										!modeKnown && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
											value: mode,
											children: [mode, t("exec.mode.removed")]
										}),
										presetRows.builtin.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("optgroup", {
											label: t("exec.mode.builtinGroup"),
											children: presetRows.builtin.map((row) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
												value: row.id,
												disabled: row.disabled,
												children: row.label
											}, row.id))
										}),
										presetRows.custom.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("optgroup", {
											label: t("exec.mode.customGroup"),
											children: presetRows.custom.map((row) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
												value: row.id,
												disabled: row.disabled,
												children: row.label
											}, row.id))
										})
									]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.field,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.fieldLabel,
									children: t("new.permission")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
									className: board_module_default.select,
									value: permission,
									onChange: (event) => {
										setPermission(event.target.value);
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "",
										children: inheritedPermission === void 0 ? t("exec.permission.default") : t("exec.permission.inheritParent", { permission: t(`exec.permission.${inheritedPermission}`) })
									}), TASK_PERMISSIONS.map((id) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: id,
										children: t(`exec.permission.${id}`)
									}, id))]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.field,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.fieldLabel,
									children: t("new.model")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
									className: board_module_default.select,
									value: model,
									onChange: (event) => {
										let next = event.target.value;
										setModel(next), setReasoningEffort((current) => reconcileReasoningEffort(models, next, current));
									},
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: "",
											children: t("exec.model.default")
										}),
										!modelKnown && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
											value: model,
											children: [model, t("exec.model.unknown")]
										}),
										models.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: item.id,
											children: modelDisplayLabel(item)
										}, item.id))
									]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ReasoningEffortField, {
								models,
								modelId: model,
								value: reasoningEffort,
								pending,
								onChange: setReasoningEffort
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(CollapsibleSection, {
						title: t("new.section.run"),
						summary: runSummary,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.scheduleToggle,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									type: "checkbox",
									checked: reuseSession,
									onChange: (event) => {
										setReuseSession(event.target.checked);
									}
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("exec.reuseSession") })]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: board_module_default.detailText,
								children: t("exec.reuseSessionHint")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.scheduleToggle,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									type: "checkbox",
									checked: goalRun,
									onChange: (event) => {
										setGoalRun(event.target.checked);
									}
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("exec.goalRun") })]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: board_module_default.detailText,
								children: t("exec.goalRunHint")
							}),
							!goalRunEnabled && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: board_module_default.detailText,
								children: t("settings.goalRunGlobalDisabledTaskOption")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.scheduleToggle,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									type: "checkbox",
									checked: skipVerification,
									onChange: (event) => {
										setSkipVerification(event.target.checked);
									}
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("exec.skipVerification") })]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: board_module_default.detailText,
								children: t("exec.skipVerificationHint")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(CollapsibleSection, {
						title: t("new.section.handover"),
						summary: handoverSummary,
						forceOpen: freezeError !== void 0,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.field,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.fieldLabel,
									children: t("new.freeze")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
									className: board_module_default.input,
									rows: 4,
									value: freezeText,
									placeholder: t("new.freezePlaceholder"),
									spellCheck: !1,
									onChange: (event) => {
										setFreezeText(event.target.value), setFreezeError(void 0);
									}
								})]
							}),
							freezeError !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: board_module_default.formError,
								children: freezeError
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.field,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.fieldLabel,
									children: t("new.handover")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
									className: board_module_default.input,
									rows: 3,
									value: handoverText,
									placeholder: t("new.handoverPlaceholder"),
									spellCheck: !1,
									onChange: (event) => {
										setHandoverText(event.target.value);
									}
								})]
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(CollapsibleSection, {
						title: t("new.section.schedule"),
						summary: scheduleSummary,
						forceOpen: scheduleError !== void 0,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
							className: board_module_default.scheduleToggle,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								type: "checkbox",
								checked: scheduleEnabled,
								onChange: (event) => {
									setScheduleEnabled(event.target.checked), event.target.checked || setScheduleError(void 0);
								}
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("detail.schedule.enable") })]
						}), scheduleEnabled && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.scheduleZone,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("detail.schedule.mode") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
									className: board_module_default.schedulePreset,
									value: scheduleMode,
									"aria-label": t("detail.schedule.mode"),
									onChange: (event) => {
										setScheduleMode(event.target.value), setScheduleError(void 0);
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "cron",
										children: t("detail.schedule.mode.cron")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "once",
										children: t("detail.schedule.mode.once")
									})]
								})]
							}),
							scheduleMode === "once" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.scheduleZone,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("detail.schedule.at") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									className: board_module_default.input,
									type: "datetime-local",
									value: scheduleAt,
									"aria-label": t("detail.schedule.at"),
									title: t("detail.schedule.atHint"),
									onChange: (event) => {
										setScheduleAt(event.target.value), setScheduleError(void 0);
									}
								})]
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: board_module_default.scheduleRow,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										className: `${board_module_default.input} ${board_module_default.scheduleInput}${scheduleError === void 0 ? "" : ` ${board_module_default.scheduleInputInvalid}`}`,
										value: scheduleCron,
										placeholder: "0 9 * * *",
										spellCheck: !1,
										"aria-label": t("detail.schedule.cron"),
										onChange: (event) => {
											setScheduleCron(event.target.value), setScheduleError(void 0);
										}
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
										className: board_module_default.schedulePreset,
										value: "",
										"aria-label": t("detail.schedule.presets"),
										onChange: (event) => {
											event.target.value !== "" && (setScheduleCron(event.target.value), setScheduleError(void 0));
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
											value: "",
											children: [t("detail.schedule.presets"), "…"]
										}), SCHEDULE_PRESETS.map((preset) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: preset.cron,
											children: t(preset.label)
										}, preset.cron))]
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
									className: board_module_default.scheduleZone,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("detail.schedule.maxRuns") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
										className: board_module_default.schedulePreset,
										value: scheduleMaxRunsChoice,
										"aria-label": t("detail.schedule.maxRuns"),
										onChange: (event) => {
											setScheduleMaxRunsChoice(event.target.value), setScheduleError(void 0), event.target.value === "custom" && setScheduleMaxRunsText(initialTask?.schedule?.maxRuns === void 0 ? "" : String(initialTask.schedule.maxRuns));
										},
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
												value: "unlimited",
												children: t("detail.schedule.maxRunsUnlimited")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
												value: "1",
												children: t("detail.schedule.maxRunsValue", { count: "1" })
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
												value: "2",
												children: t("detail.schedule.maxRunsValue", { count: "2" })
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
												value: "custom",
												children: t("detail.schedule.maxRunsCustom")
											})
										]
									})]
								}),
								scheduleMaxRunsChoice === "custom" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
									className: board_module_default.scheduleZone,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("detail.schedule.maxRuns") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										className: board_module_default.input,
										type: "number",
										min: 1,
										step: 1,
										value: scheduleMaxRunsText,
										"aria-label": t("detail.schedule.maxRuns"),
										onChange: (event) => {
											setScheduleMaxRunsText(event.target.value), setScheduleError(void 0);
										}
									})]
								})
							] }),
							scheduleError !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: board_module_default.formError,
								children: scheduleError
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.scheduleZone,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("detail.schedule.timeZone") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
									className: board_module_default.schedulePreset,
									value: scheduleZone,
									"aria-label": t("detail.schedule.timeZone"),
									title: t(scheduleMode === "once" ? "detail.schedule.zoneOnceHint" : "detail.schedule.timeZoneHint"),
									onChange: (event) => {
										setScheduleZone(event.target.value), setScheduleError(void 0);
									},
									children: zoneChoices(hostTimeZone, initialTask?.schedule?.timeZone).map((choice) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: choice.id,
										children: choice.label
									}, choice.id === "" ? "__host" : choice.id))
								})]
							}),
							scheduleError === void 0 && scheduleNextRun !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
								className: board_module_default.scheduleMeta,
								children: [
									t("detail.schedule.nextRun"),
									" ",
									nextRunLabel(scheduleNextRun, scheduleTimeZone, formatHostTimestamp, Date.now())
								]
							})
						] })]
					})
				]
			});
		}
		// src/client/board/ConfirmDialog.tsx
		/**
		* Generic confirm dialog used by destructive actions (task delete).
		*/
		/** Small confirm overlay. */
		function ConfirmDialog({ title, message, confirmLabel, danger, phase = "open", onCancel, onConfirm }) {
			let dialog = useDialog(onCancel, phase);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: board_module_default.modalBackdrop,
				"data-state": phase,
				onMouseDown: dialog.onMouseDown,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					ref: dialog.attach,
					className: board_module_default.modal,
					role: "alertdialog",
					"aria-modal": "true",
					"aria-label": title,
					tabIndex: -1,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							className: board_module_default.modalTitle,
							children: title
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: board_module_default.confirmMessage,
							children: message
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("footer", {
							className: board_module_default.modalFooter,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: board_module_default.ghostButton,
								onClick: onCancel,
								children: t("delete.cancel")
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: danger ? board_module_default.dangerButton : board_module_default.primaryButton,
								onClick: onConfirm,
								children: confirmLabel
							})]
						})
					]
				})
			});
		}
		/**
		* Labels in use, in board order (first occurrence wins, exactly like the
		* filter row), each with its usage count.
		* @param tasks - the whole ledger (board and archive).
		* @returns one row per label.
		*/
		function tagUsage(tasks) {
			let counts = /* @__PURE__ */ new Map();
			for (let task of tasks) for (let tag of task.tags ?? []) counts.set(tag.name, (counts.get(tag.name) ?? 0) + 1);
			return collectKnownTags(tasks).map((tag) => ({
				name: tag.name,
				...tag.promptPrefix === void 0 ? {} : { promptPrefix: tag.promptPrefix },
				count: counts.get(tag.name) ?? 0
			}));
		}
		/**
		* The threshold a typed value actually stands for. A number field only marks an
		* out-of-range value invalid; it still hands the value back, so the range the
		* field declares is folded in here before anything is judged: below the floor
		* becomes the floor, above the ceiling becomes the ceiling, and a value that is
		* not a number at all selects nothing (the manager then answers "no label
		* matches" instead of guessing a bound).
		* @param typed - the raw field value.
		* @returns a threshold inside the field's range, or NaN for "select nothing".
		*/
		function cleanupThreshold(typed) {
			let value = Number(typed);
			return Number.isFinite(value) ? Math.min(99, Math.max(1, value)) : NaN;
		}
		/**
		* The confirmation body for a cleanup: every label that would go, each with the
		* number of tasks it would be removed from, so the decision is made against
		* names and sizes rather than against a bare count.
		* @param candidates - what the threshold judged, in listing order.
		* @returns the sentence the confirmation shows.
		*/
		function cleanupMessage(candidates) {
			return t("tags.cleanupConfirm", {
				count: String(candidates.length),
				names: candidates.map((candidate) => candidate.name + " (" + candidate.count + ")").join(", ")
			});
		}
		/** Label-manager overlay. */
		function TagManagerModal({ controller, onClose, phase = "open" }) {
			/** The label whose row is being renamed, and the draft name. */
			let [editing, setEditing] = (0, react.useState)(void 0), [draft, setDraft] = (0, react.useState)(""), [busy, setBusy] = (0, react.useState)(!1), [error, setError] = (0, react.useState)(void 0), [confirmDelete, setConfirmDelete] = (0, react.useState)(void 0), [confirmCleanup, setConfirmCleanup] = (0, react.useState)(void 0), [threshold, setThreshold] = (0, react.useState)("5"), [notice, setNotice] = (0, react.useState)(void 0), ruleId = (0, react.useId)(), ruleText = `${t("tags.hint")}\n\n${t("tags.cleanupHint")}`, confirmPresence = usePresence(confirmDelete !== void 0), cleanupPresence = usePresence(confirmCleanup !== void 0), dialog = useDialog(() => {
				editing === void 0 ? onClose() : (setEditing(void 0), setError(void 0));
			}, phase), snapshot = controller.getSnapshot(), rows = (0, react.useMemo)(() => tagUsage(snapshot.tasks), [snapshot.tasks]), deleting = rows.find((row) => row.name === confirmDelete), mergesInto = editing === void 0 ? void 0 : rows.find((row) => row.name === draft.trim() && row.name !== editing), startRename = (row) => {
				setEditing(row.name), setDraft(row.name), setError(void 0);
			}, submitRename = async (from) => {
				let to = draft.trim();
				if (to === "" || to === from) {
					setEditing(void 0);
					return;
				}
				setBusy(!0), setError(void 0);
				let accepted = await controller.renameTag(from, to);
				setBusy(!1), accepted ? setEditing(void 0) : setError(controller.getSnapshot().transportError ?? t("tags.renameFailed"));
			}, remove = async (name) => {
				setBusy(!0), setError(void 0);
				let accepted = await controller.deleteTag(name);
				setBusy(!1), accepted || setError(controller.getSnapshot().transportError ?? t("tags.deleteFailed"));
			}, startCleanup = () => {
				setError(void 0), setNotice(void 0);
				let candidates = cleanupCandidates(controller.getSnapshot().tasks, cleanupThreshold(threshold));
				candidates.length === 0 ? setNotice(t("tags.cleanupEmpty")) : setConfirmCleanup(candidates);
			}, clearLabels = async (candidates) => {
				setBusy(!0), setError(void 0), setNotice(void 0);
				let failed = 0;
				for (let candidate of candidates) await controller.deleteTag(candidate.name) || (failed += 1);
				setBusy(!1), failed > 0 && setError(t("tags.cleanupFailed", { count: String(failed) }));
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: board_module_default.modalBackdrop,
					"data-state": phase,
					onMouseDown: dialog.onMouseDown,
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						ref: dialog.attach,
						className: board_module_default.modal,
						role: "dialog",
						"aria-modal": "true",
						"aria-label": t("tags.title"),
						tabIndex: -1,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
								className: board_module_default.modalHeader,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
										className: board_module_default.modalTitle,
										children: t("tags.title")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: board_module_default.tagCleanup,
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: board_module_default.helpTipWrap,
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													className: board_module_default.helpButton,
													"aria-label": t("tags.help"),
													"aria-describedby": ruleId,
													children: "?"
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													id: ruleId,
													className: board_module_default.helpTip,
													role: "tooltip",
													children: ruleText
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: board_module_default.scheduleZone,
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("tags.cleanupThreshold") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													className: board_module_default.input + " " + board_module_default.tagCleanupInput,
													type: "number",
													min: 1,
													max: 99,
													step: 1,
													inputMode: "numeric",
													value: threshold,
													disabled: busy,
													"aria-label": t("tags.cleanupThreshold"),
													onChange: (event) => {
														setThreshold(event.target.value), setNotice(void 0), setError(void 0);
													}
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: board_module_default.ghostButton,
												disabled: busy,
												onClick: startCleanup,
												children: t("tags.cleanup")
											})
										]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: board_module_default.iconButton,
										"aria-label": t("detail.close"),
										title: t("detail.close"),
										onClick: onClose,
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconClose, { size: 16 })
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: board_module_default.modalBody,
								children: [
									notice !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: board_module_default.tagCleanupNotice,
										role: "status",
										children: notice
									}),
									rows.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: board_module_default.detailText,
										children: t("tags.empty")
									}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
										className: board_module_default.tagManageList,
										children: rows.map((row) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
											className: board_module_default.tagManageRow,
											children: [editing === row.name ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													className: board_module_default.input + " " + board_module_default.tagManageInput,
													value: draft,
													maxLength: 32,
													spellCheck: !1,
													"aria-label": t("tags.renameLabel", { name: row.name }),
													onChange: (event) => {
														setDraft(event.target.value), setError(void 0);
													},
													onKeyDown: (event) => {
														event.key === "Enter" && submitRename(row.name);
													}
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													className: board_module_default.primaryButton,
													disabled: busy || draft.trim() === "",
													onClick: () => {
														submitRename(row.name);
													},
													children: t("tags.save")
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													className: board_module_default.ghostButton,
													disabled: busy,
													onClick: () => {
														setEditing(void 0), setError(void 0);
													},
													children: t("new.cancel")
												})
											] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: board_module_default.tagManageName,
													children: row.name
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: board_module_default.tagManageCount,
													children: t("tags.usage", { count: String(row.count) })
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													className: board_module_default.ghostButton,
													disabled: busy,
													onClick: () => {
														startRename(row);
													},
													children: t("tags.rename")
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													className: board_module_default.ghostButton,
													disabled: busy,
													onClick: () => {
														setConfirmDelete(row.name);
													},
													children: t("tags.delete")
												})
											] }), editing === row.name && mergesInto !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: board_module_default.tagManageMerge,
												children: t("tags.mergeHint", { name: mergesInto.name })
											})]
										}, row.name))
									}),
									error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: board_module_default.formError,
										children: error
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("footer", {
								className: board_module_default.modalFooter,
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: board_module_default.ghostButton,
									onClick: onClose,
									children: t("tags.done")
								})
							})
						]
					})
				}),
				confirmPresence.mounted && deleting !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ConfirmDialog, {
					title: t("tags.deleteTitle"),
					message: t("tags.deleteConfirm", {
						name: deleting.name,
						count: String(deleting.count)
					}),
					confirmLabel: t("tags.deleteOk"),
					danger: !0,
					phase: confirmPresence.phase,
					onCancel: () => {
						setConfirmDelete(void 0);
					},
					onConfirm: () => {
						setConfirmDelete(void 0), remove(deleting.name);
					}
				}),
				cleanupPresence.mounted && confirmCleanup !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ConfirmDialog, {
					title: t("tags.cleanupTitle"),
					message: cleanupMessage(confirmCleanup),
					confirmLabel: t("tags.cleanupOk"),
					danger: !0,
					phase: cleanupPresence.phase,
					onCancel: () => {
						setConfirmCleanup(void 0);
					},
					onConfirm: () => {
						let judged = confirmCleanup;
						setConfirmCleanup(void 0), clearLabels(judged);
					}
				})
			] });
		}
		// src/client/board/EditTaskModal.tsx
		/**
		* Edit-task modal: title + description + the prompt the next execution will
		* send, pre-filled from the task. Shown only for tasks that have never
		* started executing (the detail view gates on canEditTaskContent); the Host
		* still re-checks at submit, so a task that started running while the modal
		* was open fails closed and the error surfaces here.
		*/
		/** Edit-task form overlay. */
		function EditTaskModal({ controller, task, onClose, phase }) {
			let [title, setTitle] = (0, react.useState)(task.title), [description, setDescription] = (0, react.useState)(task.description), [prompt, setPrompt] = (0, react.useState)(task.prompt), [tags, setTags] = (0, react.useState)(task.tags ?? []), [attachments, setAttachments] = (0, react.useState)({
				persisted: task.attachments ?? [],
				staged: []
			}), [attachmentError, setAttachmentError] = (0, react.useState)(void 0), [error, setError] = (0, react.useState)(void 0), [pending, setPending] = (0, react.useState)(!1), submit = async () => {
				if (title.trim() === "") {
					setError(t("new.required"));
					return;
				}
				setPending(!0);
				let tagList = cleanTags(tags), uploaded = [];
				for (let staged of attachments.staged) {
					setAttachments((current) => markStaged(current, staged.id, {
						pending: !0,
						error: void 0
					}));
					try {
						let attachment = await controller.uploadAttachment(staged.file, staged.kind);
						if (attachment === void 0) throw Error(t("new.attachments.unavailable"));
						uploaded.push(attachment);
					} catch (uploadError) {
						let message = uploadError instanceof Error ? uploadError.message : String(uploadError);
						setAttachments((current) => markStaged(current, staged.id, {
							pending: !1,
							error: message
						})), setPending(!1), setError(message);
						return;
					}
				}
				let carried = dedupeAttachments([...attachments.persisted, ...uploaded]), current = task.attachments ?? [], unchanged = current.length === carried.length && current.every((attachment, index) => attachment.attachmentId === carried[index]?.attachmentId), patch = {
					title,
					description,
					prompt,
					...tagList.length > 0 ? { tags: tagList } : task.tags === void 0 ? {} : { tags: null },
					...unchanged ? {} : carried.length > 0 ? { attachments: carried } : { attachments: null }
				};
				await controller.updateTask(task.id, patch) ? onClose() : (setPending(!1), setError(controller.getSnapshot().transportError ?? t("new.required")));
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(ModalShell, {
				ariaLabel: t("edit.title"),
				title: t("edit.title"),
				error,
				pending,
				submitLabel: t("edit.save"),
				onSubmit: () => {
					submit();
				},
				onClose,
				phase,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(TaskContentFields, {
						title,
						description,
						prompt,
						onTitleChange: (value) => {
							setTitle(value), setError(void 0);
						},
						onDescriptionChange: setDescription,
						onPromptChange: setPrompt
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(TaskTagFields, {
						tags,
						knownTags: collectKnownTags(controller.getSnapshot().tasks),
						onChange: setTags
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(AttachmentField, {
						selection: attachments,
						onChange: setAttachments,
						limits: controller.getSnapshot().host?.attachmentLimits,
						disabled: pending,
						onError: (message) => {
							setAttachmentError(message);
						}
					}),
					attachmentError !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: board_module_default.formError,
						children: attachmentError
					})
				]
			});
		}
		/**
		* Mark one staged attachment row: the upload state and the failure reason.
		*/
		function markStaged(selection, id, patch) {
			return {
				...selection,
				staged: selection.staged.map((staged) => staged.id === id ? {
					...staged,
					...patch
				} : staged)
			};
		}
		/** Edit-tags modal: edit labels only, shown for tasks after first execution. */
		function EditTagsModal({ controller, task, onClose, phase }) {
			let [tags, setTags] = (0, react.useState)(task.tags ?? []), [error, setError] = (0, react.useState)(void 0), [pending, setPending] = (0, react.useState)(!1), submit = async () => {
				setPending(!0);
				let tagList = cleanTags(tags), patch = { tags: tagList.length > 0 ? tagList : null };
				await controller.updateTask(task.id, patch) ? onClose() : (setPending(!1), setError(controller.getSnapshot().transportError ?? t("new.required")));
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModalShell, {
				ariaLabel: t("detail.editTags"),
				title: t("detail.editTags"),
				error,
				pending,
				submitLabel: t("edit.save"),
				onSubmit: () => {
					submit();
				},
				onClose,
				phase,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TaskTagFields, {
					tags,
					knownTags: collectKnownTags(controller.getSnapshot().tasks),
					onChange: setTags
				})
			});
		}
		// src/client/board/LinkSubtaskModal.tsx
		/**
		* Link-subtask modal: attach an existing on-board root task under the open
		* task. The candidate list mirrors the Host lineage gate (checkParentLink), so
		* a link the Host would refuse is not offered in the first place; the Host
		* still re-checks the action at submit time.
		*/
		/** Link-subtask overlay. */
		function LinkSubtaskModal({ controller, parent, onClose, phase = "open" }) {
			let dialog = useDialog(onClose, phase), [pending, setPending] = (0, react.useState)(!1), [error, setError] = (0, react.useState)(void 0), snapshot = controller.getSnapshot(), limit = snapshot.host?.maxSubtaskDepth ?? 1, tasks = snapshot.tasks, candidates = (0, react.useMemo)(() => {
				let lineage = buildLineageIndex(tasks);
				return tasks.filter((task) => task.archivedAt === void 0 && !hasOpenExecution(task) && task.parentId === void 0 && task.id !== parent.id && checkParentLink(tasks, task.id, parent.id, limit, lineage).ok);
			}, [
				tasks,
				parent.id,
				limit
			]), link = async (taskId) => {
				setPending(!0), setError(void 0), await controller.setParent(taskId, parent.id) ? onClose() : (setPending(!1), setError(controller.getSnapshot().transportError ?? t("new.required")));
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: board_module_default.modalBackdrop,
				"data-state": phase,
				onMouseDown: dialog.onMouseDown,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					ref: dialog.attach,
					className: board_module_default.modal,
					role: "dialog",
					"aria-modal": "true",
					"aria-label": t("link.subtask.title"),
					tabIndex: -1,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							className: board_module_default.modalTitle,
							children: t("link.subtask.title")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: board_module_default.fieldHint,
							children: t("link.subtask.hint")
						}),
						candidates.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: board_module_default.detailText,
							children: t("link.subtask.empty")
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
							className: board_module_default.pickList,
							children: candidates.map((task) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
								className: board_module_default.pickRow,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: board_module_default.pickTitle,
										children: task.title
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: board_module_default.statusBadge,
										"data-status": task.status,
										children: t(STATUS_KEY[task.status])
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: board_module_default.ghostButton,
										disabled: pending,
										onClick: () => {
											link(task.id);
										},
										children: t("link.subtask.confirm")
									})
								]
							}, task.id))
						}),
						error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: board_module_default.formError,
							children: error
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("footer", {
							className: board_module_default.modalFooter,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: board_module_default.ghostButton,
								onClick: onClose,
								children: t("new.cancel")
							})
						})
					]
				})
			});
		}
		function ClampedMarkdown({ source }) {
			let [expanded, setExpanded] = (0, react.useState)(!1), [overflowing, setOverflowing] = (0, react.useState)(!1), bodyRef = (0, react.useRef)(null);
			(0, react.useEffect)(() => {
				setExpanded(!1);
			}, [source]), (0, react.useEffect)(() => {
				let node = bodyRef.current;
				if (node === null) return;
				let measure = () => {
					let declared = Number.parseFloat(getComputedStyle(node).maxHeight), clamp = Number.isFinite(declared) ? declared : 160;
					setOverflowing(node.scrollHeight > clamp + 1);
				};
				if (measure(), typeof ResizeObserver > "u") return;
				let observer = new ResizeObserver(measure);
				return observer.observe(node), () => {
					observer.disconnect();
				};
			}, [source, expanded]);
			let clamped = overflowing && !expanded;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				ref: bodyRef,
				className: board_module_default.clampBody,
				"data-clamped": clamped,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TaskMarkdown, { source })
			}), overflowing && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				className: `${board_module_default.linkButton} ${board_module_default.clampToggle}`,
				"aria-expanded": expanded,
				onClick: () => {
					setExpanded(!expanded);
				},
				children: t(expanded ? "detail.collapse" : "detail.expand")
			})] });
		}
		/**
		* Whether a recorded failure text is the missing-workspace refusal, which the
		* browser half renders in the reader's own language.
		* @param reason - the execution's recorded failure text.
		* @returns true when that run was refused for naming no workspace.
		*/
		function isMissingWorkspaceReason(reason) {
			return reason === "this card pins no workspace; choose a workspace on the card before running";
		}
		// src/client/board/VerificationReport.tsx
		/**
		* One execution's goal-acceptance report.
		*
		* Rendered inside the execution-history row, so a rerun or a scheduled run
		* keeps its OWN report and a later cycle never overwrites an earlier verdict.
		* The row itself only carries the verdict: the judge route, the acceptance
		* count, the per-criterion scores and their threshold, the findings, the
		* evidence scope and the token usage sit behind one disclosure, because the
		* same machine explanation repeated on all thirty-four rows of a card was what
		* buried the row a reader needed. Expanding it shows every field the board
		* decided on — nothing is dropped, only folded.
		*
		* Deliberately adds no new `data-dsh-part` value: the part enum is owned by the
		* cross-repository semantic-attribute contract, and this report reuses the
		* execution row's existing markup instead of extending that enum.
		*/
		/** Render one 0..1 score as a percentage. */
		function percent(value) {
			return (value * 100).toFixed(1) + "%";
		}
		/** The judge route of one attempt, with its effective reasoning level. */
		function routeLabel(attempt) {
			let model = attempt.route.provider === "" ? attempt.route.model : attempt.route.provider + "/" + attempt.route.model, effort = attempt.route.reasoningEffort;
			return t(effort === void 0 || effort === "" ? "verify.judgeNoEffort" : "verify.judge", effort === void 0 || effort === "" ? { model } : {
				model,
				effort
			});
		}
		/** Board phase → report badge key. */
		let PHASE_STATUS_KEY = {
			off: "verify.status.off",
			executing: "verify.status.pending",
			verifying: "verify.status.verifying",
			repairing: "verify.status.failed",
			passed: "verify.status.passed",
			failed: "verify.status.failed",
			invalid: "verify.status.invalidHeld"
		}, PHASE_TONE = {
			off: "neutral",
			executing: "warn",
			verifying: "warn",
			repairing: "error",
			passed: "success",
			failed: "error",
			invalid: "error"
		}, LOCATION_KEY = {
			task: "verify.location.task",
			trajectory: "verify.location.trajectory",
			workspace: "verify.location.workspace",
			baseline: "verify.location.baseline",
			unknown: "verify.location.unknown"
		};
		/** Invalid reason → locale key. */
		function invalidReasonKey(attempt) {
			switch (attempt.invalidReason) {
				case "missing-finding": return "verify.invalidReason.missing-finding";
				case "unlocatable-quote": return "verify.invalidReason.unlocatable-quote";
				case "baseline-finding": return "verify.invalidReason.baseline-finding";
				case "vacuous-finding": return "verify.invalidReason.vacuous-finding";
				case "insufficient-evidence": return "verify.invalidReason.insufficient-evidence";
				default: return "verify.invalidReason.unknown";
			}
		}
		/** Audit stage → locale key (the lightweight credential after cleanup). */
		let AUDIT_STAGE_KEY = {
			quality: "verify.cleanup.stage.quality",
			invalid: "verify.cleanup.stage.invalid",
			exception: "verify.cleanup.stage.exception",
			budget: "verify.cleanup.stage.budget"
		};
		/** Stable key for one finding row. */
		function findingKey(attempt, index) {
			return attempt.at.toString(36) + "-" + String(index);
		}
		/** One recorded attempt: a quality verdict, an invalid veto, an anomaly, or a budget stop. */
		function AttemptRow({ attempt, detailRemoved }) {
			let invalid = attempt.stage === "invalid", exception = attempt.stage !== "quality" && !invalid, result = exception ? "failed" : attempt.passed ? "succeeded" : "failed";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
				className: board_module_default.attemptRow,
				"data-result": result,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: board_module_default.attemptHead,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.executionBadge,
							"data-result": result,
							children: invalid ? t("verify.status.invalid") : exception ? t("verify.status.exception") : attempt.passed ? t("verify.status.passed") : t("verify.status.failed")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: board_module_default.executionTimes,
							children: [
								t(invalid ? "verify.attemptInvalid" : exception ? "verify.attemptException" : "verify.attempt", { index: String(attempt.index) }),
								" · ",
								routeLabel(attempt),
								!exception && !invalid && " · " + t("verify.rounds", { rounds: String(attempt.rounds) })
							]
						})]
					}),
					invalid && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.executionTimes,
						children: t("verify.invalidDetail", { reason: t(invalidReasonKey(attempt)) })
					}),
					attempt.error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.executionTimes,
						children: attempt.error
					}),
					!exception && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.executionTimes,
							children: t("verify.summary", {
								score: percent(attempt.score),
								threshold: percent(attempt.criteria[0]?.threshold ?? 0),
								baseline: percent(attempt.baseline)
							})
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.executionTimes,
							children: t("verify.criteria")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
							className: board_module_default.executionList,
							children: attempt.criteria.map((criterion) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", {
								className: board_module_default.executionTimes,
								children: t("verify.criterion", {
									name: criterion.name,
									score: percent(criterion.score),
									threshold: percent(criterion.threshold)
								})
							}, criterion.id))
						})
					] }),
					(attempt.criterionFindings ?? []).length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.executionTimes,
						children: t("verify.criterionFindings")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
						className: board_module_default.executionList,
						children: (attempt.criterionFindings ?? []).map((finding, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", {
							className: board_module_default.executionTimes,
							children: t("verify.criterionFindingFull", {
								criterion: finding.criterionId,
								location: t(LOCATION_KEY[finding.location]),
								quote: finding.quote,
								requirement: finding.requirement,
								observation: finding.observation,
								gap: finding.gap
							})
						}, findingKey(attempt, index)))
					})] }),
					attempt.findings.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.executionTimes,
						children: t("verify.findings")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
						className: board_module_default.executionList,
						children: attempt.findings.map((finding, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", {
							className: board_module_default.executionTimes,
							children: finding
						}, findingKey(attempt, index)))
					})] }),
					!exception && !invalid && attempt.findings.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.executionTimes,
						children: t(detailRemoved ? "verify.detailRemoved" : "verify.noFindings")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: board_module_default.executionTimes,
						children: [t("verify.evidence", {
							chars: String(attempt.evidence.chars),
							entries: String(attempt.evidence.entries),
							omitted: String(attempt.evidence.omittedCharacters)
						}), attempt.evidence.workspaceFiles !== void 0 && attempt.evidence.workspaceFiles > 0 ? " · " + t("verify.workspaceEvidence", { files: String(attempt.evidence.workspaceFiles) }) : ""]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: board_module_default.executionTimes,
						children: [t("verify.usage", {
							calls: String(attempt.usage.calls),
							input: String(attempt.usage.inputTokens),
							output: String(attempt.usage.outputTokens),
							reasoning: String(attempt.usage.reasoningTokens)
						}), attempt.usage.usageIncomplete === !0 ? t("verify.usageIncomplete") : ""]
					})
				]
			});
		}
		/**
		* Retention notice of one execution's acceptance detail.
		*
		* It exists so a reader never mistakes a cleaned-up report for a judge that
		* produced no evidence: the notice says the detail WAS produced and was removed
		* by the automatic cleanup, and lists the lightweight credential that survives.
		* A pending or failed cleanup is reported the same way — never as a missing
		* verdict and never as a revoked pass.
		*/
		function CleanupNotice({ cleanup }) {
			let key = cleanup.state === "cleaned" ? "verify.cleanup.cleaned" : cleanup.state === "failed" ? "verify.cleanup.failed" : "verify.cleanup.pending";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				className: board_module_default.executionTimes,
				children: cleanup.state === "failed" ? t(key, {
					attempts: String(cleanup.attempts),
					error: cleanup.lastError ?? ""
				}) : t(key)
			}), cleanup.audit.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
				className: board_module_default.executionList,
				children: cleanup.audit.map((record, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
					className: board_module_default.executionTimes,
					children: [t("verify.cleanup.audit", {
						index: String(index + 1),
						stage: t(AUDIT_STAGE_KEY[record.stage]),
						score: percent(record.score),
						hash: record.evidenceHash.slice(0, 12)
					}), record.findingSummary === void 0 ? "" : " · " + record.findingSummary]
				}, record.at.toString(36) + "-" + record.stage + "-" + String(index)))
			})] });
		}
		/**
		* Render one execution's acceptance report.
		* @param props - the execution's persisted acceptance block.
		* @returns the verdict badge with its fold-out detail, or nothing when
		* acceptance never applied.
		*/
		function VerificationReport({ verification }) {
			let [expanded, setExpanded] = (0, react.useState)(!1), presence = usePresence(expanded), panelId = (0, react.useId)(), phase = verificationPhase(verification);
			if (phase === "off" && verification.contract.enabled === !1 && verification.applicability !== "skipped") return null;
			let totals = verificationTotals(verification), route = verification.contract.route, applicabilityKey = verification.applicability === "disabled" ? "verify.applicability.disabled" : verification.applicability === "skipped" ? "verify.applicability.skipped" : verification.applicability === "goal-unavailable" ? "verify.applicability.goalUnavailable" : verification.applicability === "goal-disabled" ? "verify.applicability.goalDisabled" : verification.applicability === "team-member" ? "verify.applicability.teamMember" : void 0;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: board_module_default.verifyReport,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: board_module_default.verifyBadge,
					"data-tone": PHASE_TONE[phase],
					"aria-expanded": expanded,
					"aria-controls": panelId,
					onClick: () => {
						setExpanded(!expanded);
					},
					children: [
						t("verify.title"),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.verifyVerdict,
							children: t(PHASE_STATUS_KEY[phase])
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.disclosureChevron,
							"data-open": expanded,
							"aria-hidden": "true"
						})
					]
				}), presence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: board_module_default.verifyPanel,
					id: panelId,
					"data-state": presence.phase,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.executionTimes,
							children: t("verify.invalidCounts", {
								quality: String(qualityAttempts(verification).length),
								max: "2",
								invalid: String(invalidAttempts(verification).length),
								maxInvalid: "2",
								exceptions: String(exceptionAttempts(verification).length)
							})
						}),
						route !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.executionTimes,
							children: verification.contract.modelSource === "inherit" ? t("verify.judgeInherited", { model: route.provider + "/" + route.model }) : t(route.reasoningEffort === void 0 || route.reasoningEffort === "" ? "verify.judgeNoEffort" : "verify.judge", {
								model: route.provider + "/" + route.model,
								...route.reasoningEffort === void 0 ? {} : { effort: route.reasoningEffort }
							})
						}),
						verification.contract.effortFallback !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.executionTimes,
							children: t("verify.effortFallback", {
								requested: verification.contract.effortFallback.requested,
								resolved: verification.contract.effortFallback.resolved ?? t("settings.goalVerificationResolvedNoEffort")
							})
						}),
						applicabilityKey !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.executionTimes,
							children: t(applicabilityKey)
						}),
						verification.failedReason !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.executionTimes,
							children: t("verify.finalFailure", { reason: verification.failedReason })
						}),
						totals.calls > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: board_module_default.executionTimes,
							children: [t("verify.usage", {
								calls: String(totals.calls),
								input: String(totals.inputTokens),
								output: String(totals.outputTokens),
								reasoning: String(totals.reasoningTokens)
							}), totals.usageIncomplete ? t("verify.usageIncomplete") : ""]
						}),
						verification.attempts.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
							className: board_module_default.executionList,
							children: [...verification.attempts].reverse().map((attempt) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(AttemptRow, {
								attempt,
								detailRemoved: verification.cleanup?.state === "cleaned"
							}, attempt.at.toString(36) + "-" + attempt.stage + "-" + String(attempt.index)))
						}),
						verification.cleanup !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CleanupNotice, { cleanup: verification.cleanup })
					]
				})]
			});
		}
		/** Execution outcome → locale key, shared with the history's folded summary. */
		let EXECUTION_RESULT_KEY = {
			succeeded: "detail.result.succeeded",
			failed: "detail.result.failed",
			cancelled: "detail.result.cancelled"
		};
		/** One execution-history row: identity on the head line, evidence below it. */
		function ExecutionRow({ execution, timeZone, onOpen }) {
			let result = execution.result, external = execution.external === !0;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
				className: board_module_default.executionRow,
				"data-result": result,
				"data-execution-id": execution.id,
				"data-external": external ? "true" : void 0,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: board_module_default.executionRowHead,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.executionBadge,
							"data-result": result,
							children: t(result === void 0 ? "detail.result.running" : EXECUTION_RESULT_KEY[result])
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: board_module_default.executionTimes,
							children: [
								t("detail.executionStarted"),
								" ",
								formatTime(execution.startedAt, timeZone),
								execution.endedAt !== void 0 && ` · ${t("detail.executionEnded")} ${formatTime(execution.endedAt, timeZone)}`
							]
						}),
						execution.sessionId !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
							type: "button",
							className: board_module_default.executionSession,
							onClick: () => {
								onOpen(execution.sessionId);
							},
							title: execution.sessionId,
							children: [t("detail.viewSession"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconSession, { size: 13 })]
						})
					]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: board_module_default.executionRowEvidence,
					children: [
						external && execution.initiatedBy !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.executionTimes,
							title: execution.initiatedBy,
							children: t("detail.execution.external", { agent: execution.initiatedBy })
						}),
						!external && execution.initiatedBy !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.executionTimes,
							title: execution.initiatedBy,
							children: t("detail.execution.initiator", { session: execution.initiatedBy })
						}),
						execution.verification !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(VerificationReport, { verification: execution.verification }),
						execution.error !== void 0 && execution.error !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.executionError,
							children: isMissingWorkspaceReason(execution.error) ? t("exec.error.noWorkspace") : execution.error
						})
					]
				})]
			});
		}
		/**
		* Render one card's execution history.
		* @param props - the card's executions, its time zone and the session jump.
		* @returns the newest rows, the disclosure for the rest, and nothing else.
		*/
		function ExecutionLog({ executions, timeZone, onOpenSession }) {
			let [expanded, setExpanded] = (0, react.useState)(!1), presence = usePresence(expanded), logId = (0, react.useId)(), recent = [...executions].reverse(), visible = recent.slice(0, 5), older = recent.slice(5), row = (execution) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ExecutionRow, {
				execution,
				timeZone,
				onOpen: onOpenSession
			}, execution.id);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: board_module_default.executionLog,
				id: logId,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
						className: board_module_default.executionList,
						children: visible.map(row)
					}),
					older.length > 0 && presence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: board_module_default.executionExtra,
						"data-execution-fold": presence.phase,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
							className: board_module_default.executionList,
							children: older.map(row)
						})
					}),
					older.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: `${board_module_default.linkButton} ${board_module_default.executionDisclosure}`,
						"aria-expanded": expanded,
						"aria-controls": logId,
						onClick: () => {
							setExpanded(!expanded);
						},
						children: [expanded ? t("detail.collapse") : t("detail.execution.showAll", { count: String(recent.length) }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.disclosureChevron,
							"data-open": expanded,
							"aria-hidden": "true"
						})]
					})
				]
			});
		}
		// src/client/board/TaskDetail.tsx
		/**
		* Task detail: the full view of one task — content, prompt, execution
		* history — and the only place execution can be triggered. Also offers
		* delete (with confirmation), manual status moves, and a jump to the
		* execution's session transcript.
		*/
		/**
		* A compact action menu: one trigger on the panel's control track, the choices
		* only while it is open, Escape or an outside press to close, and focus back on
		* the trigger afterwards. The panel's dialog owns Escape on `document` in the
		* capture phase, so the menu answers from the window leg of the same event —
		* otherwise the press would close the whole detail view under the menu.
		*/
		function ActionMenu({ label, items, disabled }) {
			let [open, setOpen] = (0, react.useState)(!1), rootRef = (0, react.useRef)(null), triggerRef = (0, react.useRef)(null), menuRef = (0, react.useRef)(null), menuId = (0, react.useId)(), close = (0, react.useCallback)((restoreFocus) => {
				setOpen(!1), restoreFocus && triggerRef.current?.focus();
			}, []);
			return (0, react.useEffect)(() => {
				if (!open) return;
				let onKeyDown = (event) => {
					event.key === "Escape" && (event.stopPropagation(), setOpen(!1), triggerRef.current?.focus());
				}, onPointerDown = (event) => {
					let root = rootRef.current;
					root !== null && event.target instanceof Node && root.contains(event.target) || setOpen(!1);
				};
				return window.addEventListener("keydown", onKeyDown, !0), document.addEventListener("mousedown", onPointerDown, !0), () => {
					window.removeEventListener("keydown", onKeyDown, !0), document.removeEventListener("mousedown", onPointerDown, !0);
				};
			}, [open]), (0, react.useEffect)(() => {
				open && menuRef.current?.querySelector("[role=\"menuitem\"]:not([disabled])")?.focus();
			}, [open]), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: board_module_default.menuRoot,
				ref: rootRef,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					ref: triggerRef,
					type: "button",
					className: board_module_default.ghostButton,
					"aria-haspopup": "menu",
					"aria-expanded": open,
					"aria-controls": menuId,
					disabled,
					onClick: () => {
						setOpen(!open);
					},
					children: [label, /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: board_module_default.menuChevron,
						"data-open": open,
						"aria-hidden": "true"
					})]
				}), open && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					ref: menuRef,
					id: menuId,
					className: board_module_default.menuPanel,
					role: "menu",
					"aria-label": label,
					children: items.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						role: "menuitem",
						className: board_module_default.menuItem,
						disabled: item.disabled,
						title: item.title,
						onClick: () => {
							close(!0), item.onSelect();
						},
						children: item.label
					}, item.key))
				})]
			});
		}
		/**
		* One folded region of the detail panel.
		*
		* It reuses the task form's region contract verbatim — `.formSection`, the
		* chevron drawn from borders, the one-line summary, `data-open`, the
		* `data-dsh-part="form-section"` part the semantic-attribute contract already
		* owns — and adds the two things a panel fold needs that a dialog region does
		* not: an `aria-controls` target and a paired exit leg (`usePresence` keeps the
		* body mounted until the close has run). The panel cannot reach into the form
		* module to extend its copy, so the shape is mirrored here rather than forked
		* into a third disclosure style.
		*/
		function FoldSection({ title, summary, hint, children }) {
			let [open, setOpen] = (0, react.useState)(!1), presence = usePresence(open), panelId = (0, react.useId)(), headerRef = (0, react.useRef)(null), fullLine = hint ?? summary;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: board_module_default.formSection,
				"data-dsh-part": "form-section",
				"data-open": open ? "true" : void 0,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					ref: headerRef,
					type: "button",
					className: board_module_default.formSectionHeader,
					"aria-expanded": open,
					"aria-controls": panelId,
					title: fullLine === "" ? void 0 : fullLine,
					onClick: () => {
						if (open) {
							let body = panelId === "" ? null : document.getElementById(panelId);
							body !== null && body.contains(document.activeElement) && headerRef.current?.focus();
						}
						setOpen(!open);
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.formSectionChevron,
							"aria-hidden": "true"
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.formSectionTitle,
							children: title
						}),
						!open && summary !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.formSectionSummary,
							children: summary
						})
					]
				}), presence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: board_module_default.formSectionBody,
					id: panelId,
					"data-state": presence.phase,
					children
				})]
			});
		}
		/** The execution-target editor: workspace / mode / permission pickers. */
		function ExecutionSettingsSection({ controller, task, pending, executionOptions, goalRunEnabled }) {
			let options = executionOptions, models = options.models ?? [], workspaceId = task.workspaceId ?? "", mode = task.mode ?? "", permission = task.permission ?? "", model = task.model ?? "", reasoningEffort = task.reasoningEffort ?? "", workspaceKnown = workspaceId === "" || options.workspaces.some((item) => item.workspaceId === workspaceId), modeKnown = mode === "" || options.presets.some((item) => item.id === mode), modelKnown = model === "" || models.some((item) => item.id === model), advancedOn = [];
			task.reuseSession === !0 && advancedOn.push(t("detail.settings.summary.reuseSession")), task.goalRun === !0 && advancedOn.push(t("detail.settings.summary.goal")), task.skipVerification === !0 && advancedOn.push(t("detail.settings.summary.skipVerification"));
			let advancedSummary = advancedOn.length === 0 ? t("detail.settings.summary.none") : advancedOn.join(" · ");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: board_module_default.detailSection,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("detail.executionSettings") }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: board_module_default.detailText,
						title: t("exec.hint"),
						children: t("exec.hint.short")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: board_module_default.field,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.fieldLabel,
							children: t("new.workspace")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
							className: board_module_default.select,
							value: workspaceId,
							disabled: pending,
							onChange: (event) => {
								controller.updateTask(task.id, { workspaceId: event.target.value });
							},
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
									value: "",
									children: t("exec.workspace.recent")
								}),
								!workspaceKnown && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
									value: workspaceId,
									children: [workspaceId, t("exec.mode.removed")]
								}),
								options.workspaces.map((workspace) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
									value: workspace.workspaceId,
									children: workspace.title
								}, workspace.workspaceId))
							]
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: board_module_default.field,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.fieldLabel,
							children: t("new.agentPreset")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
							className: board_module_default.select,
							value: mode,
							disabled: pending,
							onChange: (event) => {
								controller.updateTask(task.id, { mode: event.target.value });
							},
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
									value: "",
									children: inheritPresetLabel(options.presets)
								}),
								!modeKnown && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
									value: mode,
									children: [mode, t("exec.mode.removed")]
								}),
								options.presets.map((preset) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
									value: preset.id,
									disabled: preset.broken !== void 0,
									children: [
										presetLabel(preset),
										preset.isDefault ? t("exec.mode.defaultSuffix") : "",
										preset.broken === void 0 ? "" : t("exec.mode.brokenSuffix")
									]
								}, preset.id))
							]
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: board_module_default.field,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.fieldLabel,
							children: t("new.permission")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
							className: board_module_default.select,
							value: permission,
							disabled: pending,
							onChange: (event) => {
								controller.updateTask(task.id, { permission: event.target.value === "" ? void 0 : event.target.value });
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: "",
								children: t("exec.permission.default")
							}), TASK_PERMISSIONS.map((id) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: id,
								children: t(`exec.permission.${id}`)
							}, id))]
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: board_module_default.field,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: board_module_default.fieldLabel,
							children: t("new.model")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
							className: board_module_default.select,
							value: model,
							disabled: pending,
							onChange: (event) => {
								let next = event.target.value, effort = reconcileReasoningEffort(models, next, reasoningEffort);
								controller.updateTask(task.id, {
									model: next,
									...effort === reasoningEffort ? {} : { reasoningEffort: effort }
								});
							},
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
									value: "",
									children: t("exec.model.default")
								}),
								!modelKnown && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
									value: model,
									children: [model, t("exec.model.unknown")]
								}),
								models.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
									value: item.id,
									children: modelDisplayLabel(item)
								}, item.id))
							]
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ReasoningEffortField, {
						models,
						modelId: model,
						value: reasoningEffort,
						pending,
						onChange: (effort) => {
							controller.updateTask(task.id, { reasoningEffort: effort });
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(FoldSection, {
						title: t("detail.settings.advanced"),
						summary: advancedSummary,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.scheduleToggle,
								title: t("exec.reuseSessionHint"),
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									type: "checkbox",
									checked: task.reuseSession === !0,
									disabled: pending,
									onChange: (event) => {
										controller.updateTask(task.id, { reuseSession: event.target.checked });
									}
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("exec.reuseSession") })]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: board_module_default.detailMeta,
								children: t("exec.reuseSessionHint.short")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.scheduleToggle,
								title: t("exec.goalRunHint"),
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									type: "checkbox",
									checked: task.goalRun === !0,
									disabled: pending,
									onChange: (event) => {
										controller.updateTask(task.id, { goalRun: event.target.checked });
									}
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("exec.goalRun") })]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: board_module_default.detailMeta,
								children: t("exec.goalRunHint.short")
							}),
							!goalRunEnabled && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: board_module_default.detailMeta,
								title: t("settings.goalRunGlobalDisabledTaskOption"),
								children: t("exec.goalRunGlobalOff")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.scheduleToggle,
								title: t("exec.skipVerificationHint"),
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									type: "checkbox",
									checked: task.skipVerification === !0,
									disabled: pending,
									onChange: (event) => {
										controller.updateTask(task.id, { skipVerification: event.target.checked });
									}
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("exec.skipVerification") })]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: board_module_default.detailMeta,
								children: t("exec.skipVerificationHint.short")
							})
						]
					})
				]
			});
		}
		/**
		* The scheduled-runs editor. A one-shot has one planned instant; a recurring
		* rule has a cron expression, an optional run cap, and a zone. The editor
		* shows the rule's own state (next target, run counter, stop/skip record) and
		* can cancel a future plan.
		*/
		function ScheduleSection({ controller, task, pending }) {
			let schedule = task.schedule, hostTimeZone = controller.getSnapshot().host?.scheduler.timeZone, [zone, setZone] = (0, react.useState)(schedule?.timeZone ?? ""), [mode, setMode] = (0, react.useState)(schedule?.mode ?? "cron"), [cron, setCron] = (0, react.useState)(schedule?.cron ?? "0 9 * * *"), [atText, setAtText] = (0, react.useState)(() => schedule?.at === void 0 ? defaultZonedInputValue(Date.now(), schedule?.timeZone ?? hostTimeZone) : zonedInputValue(schedule.at, schedule?.timeZone ?? hostTimeZone)), [maxRunsChoice, setMaxRunsChoice] = (0, react.useState)(() => runCapOption(schedule?.maxRuns)), [maxRunsText, setMaxRunsText] = (0, react.useState)(schedule?.maxRuns === void 0 ? "" : String(schedule.maxRuns)), [enabled, setEnabled] = (0, react.useState)(schedule?.enabled ?? !1), [nextRunAt, setNextRunAt] = (0, react.useState)(schedule?.nextRunAt), [lastTriggeredAt, setLastTriggeredAt] = (0, react.useState)(schedule?.lastTriggeredAt), [error, setError] = (0, react.useState)(void 0), now = Date.now();
			(0, react.useEffect)(() => {
				setMode(schedule?.mode ?? "cron"), setCron(schedule?.cron ?? "0 9 * * *"), setZone(schedule?.timeZone ?? ""), setAtText(schedule?.at === void 0 ? defaultZonedInputValue(Date.now(), schedule?.timeZone ?? hostTimeZone) : zonedInputValue(schedule.at, schedule?.timeZone ?? hostTimeZone)), setMaxRunsChoice(runCapOption(schedule?.maxRuns)), setMaxRunsText(schedule?.maxRuns === void 0 ? "" : String(schedule.maxRuns)), setEnabled(schedule?.enabled ?? !1), setNextRunAt(schedule?.nextRunAt), setLastTriggeredAt(schedule?.lastTriggeredAt), setError(void 0);
			}, [
				task.id,
				hostTimeZone,
				schedule?.mode,
				schedule?.enabled,
				schedule?.cron,
				schedule?.at,
				schedule?.timeZone,
				schedule?.nextRunAt,
				schedule?.lastTriggeredAt,
				schedule?.maxRuns
			]);
			/** Validate + persist the current cron text (Enter or blur). */
			let saveCron = (value) => {
				let trimmed = value.trim();
				setCron(trimmed), trimmed === "" || !isValidCron(trimmed) ? setError(t("detail.schedule.invalid")) : (setError(void 0), controller.setSchedule(task.id, {
					mode: "cron",
					cron: trimmed
				}));
			}, saveAt = (value) => {
				setAtText(value);
				let at = parseZonedInput(value, effectiveZone);
				at === void 0 || at <= now ? setError(t("detail.schedule.atInvalid")) : (setError(void 0), controller.setSchedule(task.id, {
					mode: "once",
					at
				}));
			}, changeMode = (next) => {
				if (next === "once") {
					let at = parseZonedInput(atText, effectiveZone);
					if (at === void 0 || at <= now) {
						setError(t("detail.schedule.atInvalid"));
						return;
					}
					setMode("once"), setError(void 0), controller.setSchedule(task.id, {
						mode: "once",
						at
					});
					return;
				}
				let trimmed = cron.trim();
				trimmed === "" || !isValidCron(trimmed) ? setError(t("detail.schedule.invalid")) : (setMode("cron"), setError(void 0), controller.setSchedule(task.id, {
					mode: "cron",
					cron: trimmed
				}));
			}, changeZone = (value) => {
				setZone(value), setError(void 0), mode === "once" && schedule?.at !== void 0 ? (setAtText(zonedInputValue(schedule.at, value === "" ? hostTimeZone : value)), controller.setSchedule(task.id, {
					mode: "once",
					timeZone: value === "" ? null : value
				})) : controller.setSchedule(task.id, { timeZone: value === "" ? null : value });
			}, applyMaxRuns = (choice) => {
				setMaxRunsChoice(choice), setError(void 0), choice === "unlimited" ? controller.setSchedule(task.id, { maxRuns: null }) : choice === "custom" ? setMaxRunsText(schedule?.maxRuns === void 0 ? "" : String(schedule.maxRuns)) : controller.setSchedule(task.id, { maxRuns: Number(choice) });
			}, saveCustomMaxRuns = (value) => {
				setMaxRunsText(value);
				let parsed = Number(value.trim());
				value.trim() === "" || !Number.isInteger(parsed) || parsed < 1 ? setError(t("detail.schedule.maxRunsInvalid")) : (setError(void 0), controller.setSchedule(task.id, { maxRuns: parsed }));
			}, toggleEnabled = (next) => {
				if (next && mode === "once") {
					let at = parseZonedInput(atText, effectiveZone);
					if (at === void 0 || at <= now) {
						setError(t("detail.schedule.atInvalid"));
						return;
					}
					setError(void 0), controller.setSchedule(task.id, {
						mode: "once",
						at,
						enabled: !0
					}) && !controller.isHostBacked() && setEnabled(!0);
					return;
				}
				let trimmed = cron.trim();
				next && (trimmed === "" || !isValidCron(trimmed)) ? setError(t("detail.schedule.invalid")) : (setError(void 0), controller.setSchedule(task.id, {
					enabled: next,
					...next && trimmed !== schedule?.cron ? { cron: trimmed } : {}
				}) && !controller.isHostBacked() && setEnabled(next));
			}, cancelSchedule = () => {
				setError(void 0), controller.setSchedule(task.id, { enabled: !1 }) && !controller.isHostBacked() && setEnabled(!1);
			}, applyPreset = (preset) => {
				preset !== "" && (setCron(preset), setMode("cron"), setError(void 0), controller.setSchedule(task.id, {
					mode: "cron",
					cron: preset
				}));
			}, effectiveZone = zone === "" ? hostTimeZone : zone, nextLabel = !enabled || nextRunAt === void 0 ? t("detail.schedule.notScheduled") : nextRunAt <= now ? t("detail.schedule.dueSoon") : nextRunLabel(nextRunAt, effectiveZone, formatHostTimestamp, now), lastLabel = lastTriggeredAt === void 0 ? "—" : formatHostTimestamp(lastTriggeredAt, effectiveZone), zones = zoneChoices(hostTimeZone, schedule?.timeZone), budget = schedule === void 0 ? void 0 : budgetLabel(schedule), ended = schedule === void 0 ? void 0 : endedLabel(schedule), skipped = schedule === void 0 ? void 0 : skippedLabel(schedule), plannedAt = mode === "once" ? parseZonedInput(atText, effectiveZone) : void 0, planLabel = mode === "once" ? t("detail.schedule.summary.planOnce", { time: plannedAt === void 0 ? "—" : formatHostTimestamp(plannedAt, effectiveZone) }) : t("detail.schedule.summary.planCron", { cron: cron.trim() === "" ? "—" : cron.trim() }), scheduleHint = enabled && ended === void 0 ? t("detail.schedule.summary.onFull", {
				plan: planLabel,
				next: nextLabel
			}) : void 0, scheduleSummary = ended === void 0 ? enabled ? t("detail.schedule.summary.on", { next: nextLabel }) : skipped === void 0 ? t("detail.schedule.summary.off") : t("detail.schedule.skipped", { reason: skipped }) : t("detail.schedule.ended", { reason: ended });
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(FoldSection, {
				title: t("detail.schedule"),
				summary: scheduleSummary,
				hint: scheduleHint,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: board_module_default.scheduleToggle,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							type: "checkbox",
							checked: enabled,
							disabled: pending,
							onChange: (event) => {
								toggleEnabled(event.target.checked);
							}
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("detail.schedule.enable") })]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: board_module_default.scheduleZone,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("detail.schedule.mode") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
							className: board_module_default.schedulePreset,
							value: mode,
							disabled: pending,
							"aria-label": t("detail.schedule.mode"),
							onChange: (event) => {
								changeMode(event.target.value);
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: "cron",
								children: t("detail.schedule.mode.cron")
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: "once",
								children: t("detail.schedule.mode.once")
							})]
						})]
					}),
					mode === "once" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: board_module_default.scheduleZone,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("detail.schedule.at") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							className: board_module_default.input,
							type: "datetime-local",
							value: atText,
							disabled: pending,
							"aria-label": t("detail.schedule.at"),
							title: t("detail.schedule.atHint"),
							onChange: (event) => {
								setAtText(event.target.value), setError(void 0);
							},
							onBlur: () => {
								saveAt(atText);
							}
						})]
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: board_module_default.scheduleRow,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								className: `${board_module_default.input} ${board_module_default.scheduleInput}${error === void 0 ? "" : ` ${board_module_default.scheduleInputInvalid}`}`,
								value: cron,
								disabled: pending,
								placeholder: "0 9 * * *",
								spellCheck: !1,
								"aria-label": t("detail.schedule.cron"),
								onChange: (event) => {
									setCron(event.target.value), setError(void 0);
								},
								onBlur: () => {
									saveCron(cron);
								},
								onKeyDown: (event) => {
									event.key === "Enter" && saveCron(cron);
								}
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
								className: board_module_default.schedulePreset,
								value: "",
								disabled: pending,
								"aria-label": t("detail.schedule.presets"),
								onChange: (event) => {
									applyPreset(event.target.value);
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
									value: "",
									children: [t("detail.schedule.presets"), "…"]
								}), SCHEDULE_PRESETS.map((preset) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
									value: preset.cron,
									children: t(preset.label)
								}, preset.cron))]
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
							className: board_module_default.scheduleZone,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("detail.schedule.maxRuns") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
								className: board_module_default.schedulePreset,
								value: maxRunsChoice,
								disabled: pending,
								"aria-label": t("detail.schedule.maxRuns"),
								onChange: (event) => {
									applyMaxRuns(event.target.value);
								},
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "unlimited",
										children: t("detail.schedule.maxRunsUnlimited")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "1",
										children: t("detail.schedule.maxRunsValue", { count: "1" })
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "2",
										children: t("detail.schedule.maxRunsValue", { count: "2" })
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "custom",
										children: t("detail.schedule.maxRunsCustom")
									})
								]
							})]
						}),
						maxRunsChoice === "custom" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
							className: board_module_default.scheduleZone,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("detail.schedule.maxRuns") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								className: board_module_default.input,
								type: "number",
								min: 1,
								step: 1,
								value: maxRunsText,
								disabled: pending,
								"aria-label": t("detail.schedule.maxRuns"),
								onChange: (event) => {
									setMaxRunsText(event.target.value);
								},
								onBlur: () => {
									saveCustomMaxRuns(maxRunsText);
								}
							})]
						})
					] }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: board_module_default.scheduleZone,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("detail.schedule.timeZone") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
							className: board_module_default.schedulePreset,
							value: zone,
							disabled: pending,
							"aria-label": t("detail.schedule.timeZone"),
							title: t(mode === "once" ? "detail.schedule.zoneOnceHint" : "detail.schedule.timeZoneHint"),
							onChange: (event) => {
								changeZone(event.target.value);
							},
							children: zones.map((choice) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: choice.id,
								children: choice.label
							}, choice.id === "" ? "__host" : choice.id))
						})]
					}),
					error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: board_module_default.formError,
						children: error
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: board_module_default.scheduleMeta,
						children: [
							t("detail.schedule.nextRun"),
							" ",
							nextLabel,
							" · ",
							t("detail.schedule.lastTriggered"),
							" ",
							lastLabel
						]
					}),
					budget !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: board_module_default.scheduleMeta,
						children: budget
					}),
					ended !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: board_module_default.scheduleMeta,
						children: ended
					}),
					ended === void 0 && skipped !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: board_module_default.scheduleMeta,
						children: skipped
					}),
					enabled && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: board_module_default.ghostButton,
						disabled: pending,
						onClick: cancelSchedule,
						children: t("detail.schedule.cancel")
					})
				]
			});
		}
		/**
		* The read-only note under the subtask list. A card with unfinished descendants
		* runs as ONE session — that card's own — which reads the subtasks and hands
		* them off in dependency order, so the note states what the run does instead of
		* promising a session per member. It counts the same members the run hands off
		* (`joinsCascadeRun` leaves a finished subtask alone, and an archived card never
		* runs at all), and stays a sentence: nothing here is a card field.
		*/
		function subtaskDispatchNote(task, tasks, maxSubtaskDepth) {
			let pending = descendantTasks(tasks, task.id, maxSubtaskDepth).filter((descendant) => descendant.archivedAt === void 0 && joinsCascadeRun(descendant, task.id));
			return pending.length > 0 ? t("detail.subtasks.runHint", { count: String(pending.length) }) : t("detail.subtasks.runHintSettled");
		}
		/**
		* The subtask block: the parent link, the direct subtasks with their status,
		* and the actions that grow or prune the tree. Every gate here mirrors the
		* Host lineage gate for affordance only; the Host re-checks the action.
		*/
		function SubtaskSection({ controller, task, pending, archived, snapshot }) {
			let [showAdd, setShowAdd] = (0, react.useState)(!1), [showLink, setShowLink] = (0, react.useState)(!1), addPresence = usePresence(showAdd), linkPresence = usePresence(showLink), tasks = snapshot.tasks, parent = task.parentId === void 0 ? void 0 : tasks.find((candidate) => candidate.id === task.parentId), children = directSubtasks(tasks, task.id), limit = snapshot.host?.maxSubtaskDepth ?? 1, canAddChild = taskDepth(tasks, task.id) + 1 <= limit, editable = !archived && !pending;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: board_module_default.detailSection,
				"data-dsh-part": "subtasks",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("detail.subtasks") }),
					parent !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: board_module_default.detailText,
						children: [
							t("detail.parent"),
							":",
							" ",
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: board_module_default.linkButton,
								title: t("detail.parent.open"),
								onClick: () => {
									controller.openTask(parent.id);
								},
								children: parent.title
							})
						]
					}),
					children.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: board_module_default.detailText,
						children: t("detail.subtasks.empty")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
						className: board_module_default.subtaskList,
						children: children.map((child) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
							className: board_module_default.subtaskRow,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: board_module_default.linkButton,
									onClick: () => {
										controller.openTask(child.id);
									},
									children: child.title
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.statusBadge,
									"data-status": child.status,
									children: t(STATUS_KEY[child.status])
								}),
								!archived && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: board_module_default.linkButton,
									disabled: pending || hasOpenExecution(child),
									title: hasOpenExecution(child) ? t("detail.subtasks.runningLock") : void 0,
									onClick: () => {
										controller.setParent(child.id, null);
									},
									children: t("detail.subtasks.detach")
								})
							]
						}, child.id))
					}),
					children.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: board_module_default.detailText,
						children: subtaskDispatchNote(task, tasks, limit)
					}),
					!archived && (canAddChild ? controller.isHostBacked() ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: board_module_default.subtaskAddRow,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
							type: "button",
							className: board_module_default.ghostButton,
							disabled: !editable,
							onClick: () => {
								setShowAdd(!0);
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconPlus, { size: 14 }), t("detail.subtasks.add")]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: board_module_default.ghostButton,
							disabled: !editable,
							onClick: () => {
								setShowLink(!0);
							},
							children: t("detail.subtasks.link")
						})]
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: board_module_default.detailMeta,
						children: t("detail.subtasks.hostOnly")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: board_module_default.detailMeta,
						children: t("detail.subtasks.depthLimit", { depth: String(limit) })
					})),
					addPresence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(NewTaskModal, {
						controller,
						parentTask: task,
						phase: addPresence.phase,
						onClose: () => {
							setShowAdd(!1);
						}
					}),
					linkPresence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(LinkSubtaskModal, {
						controller,
						parent: task,
						phase: linkPresence.phase,
						onClose: () => {
							setShowLink(!1);
						}
					})
				]
			});
		}
		/** Task detail overlay. */
		function TaskDetail({ controller, task, phase = "open" }) {
			let [confirmDelete, setConfirmDelete] = (0, react.useState)(!1), [showEdit, setShowEdit] = (0, react.useState)(!1), [showEditTags, setShowEditTags] = (0, react.useState)(!1), [showDuplicate, setShowDuplicate] = (0, react.useState)(!1), [latest, setLatest] = (0, react.useState)(task);
			(0, react.useEffect)(() => {
				setLatest(task);
			}, [task]), (0, react.useEffect)(() => {
				setShowEdit(!1), setShowEditTags(!1), setShowDuplicate(!1);
			}, [task.id]);
			let current = latest, seats = useTaskBoardSeats(), dispatch = (0, react.useCallback)((request) => controller.dispatchExtension(request), [controller]), snapshot = controller.getSnapshot(), busy = hasOpenExecution(current), archived = current.archivedAt !== void 0, pending = snapshot.pendingTaskIds.includes(current.id), transportError = snapshot.transportError, timeZone = snapshot.host?.scheduler.timeZone, permissionPending = requiresPermissionConfirmation(current, snapshot.host?.sessionDefaultPermission), subtaskChildren = directSubtasks(snapshot.tasks, current.id), subtaskDepthLimit = snapshot.host?.maxSubtaskDepth ?? 1, dialog = useDialog(() => {
				controller.closeTask();
			}, phase), editOpen = showEdit && !archived && canEditTaskContent(current), tagsOpen = showEditTags && !archived && !busy, duplicateOpen = showDuplicate && !archived, confirmPresence = usePresence(confirmDelete), editPresence = usePresence(editOpen), tagsPresence = usePresence(tagsOpen), duplicatePresence = usePresence(duplicateOpen), latestExecution = current.executions[current.executions.length - 1], historySummary = latestExecution === void 0 ? t("detail.noExecution") : t("detail.execution.summary", {
				count: String(current.executions.length),
				time: formatTime(latestExecution.endedAt ?? latestExecution.startedAt, timeZone),
				result: latestExecution.result === void 0 ? t("detail.result.running") : t(EXECUTION_RESULT_KEY[latestExecution.result])
			}), headerActions = [];
			return archived || (headerActions.push({
				key: "duplicate",
				label: canEditTaskContent(current) ? t("detail.duplicate") : t("detail.duplicateAndEdit"),
				disabled: pending,
				onSelect: () => {
					setShowDuplicate(!0);
				}
			}), (current.status === "done" || current.status === "failed") && headerActions.push({
				key: "archive",
				label: t("detail.archive"),
				disabled: pending,
				onSelect: () => {
					controller.archiveTask(current.id);
				}
			})), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: board_module_default.modalBackdrop,
				"data-state": phase,
				onMouseDown: dialog.onMouseDown,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						ref: dialog.attach,
						className: board_module_default.detail,
						role: "dialog",
						"aria-modal": "true",
						"aria-label": t("detail.title"),
						tabIndex: -1,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
								className: board_module_default.detailHeader,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
										className: board_module_default.detailTitle,
										children: current.title
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: board_module_default.statusBadge,
										"data-status": archived ? "archived" : current.status,
										children: t(archived ? "board.archive" : STATUS_KEY[current.status])
									}),
									headerActions.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ActionMenu, {
										label: t("detail.more"),
										items: headerActions,
										disabled: pending
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: board_module_default.iconButton,
										"aria-label": t("detail.close"),
										title: t("detail.close"),
										onClick: () => {
											controller.closeTask();
										},
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconClose, { size: 16 })
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: board_module_default.detailBody,
								children: [transportError !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: board_module_default.formError,
									children: [
										t("board.hostError", { error: transportError }),
										" ",
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: board_module_default.linkButton,
											onClick: () => {
												controller.retryHostSync();
											},
											children: t("board.retryHost")
										})
									]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: board_module_default.detailColumns,
									"data-detail-layout": "columns",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: board_module_default.detailColumn,
										"data-detail-column": "content",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
												className: board_module_default.detailSection,
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("detail.description") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ClampedMarkdown, { source: current.description === "" ? "—" : current.description })]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
												className: board_module_default.detailSection,
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("detail.prompt") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ClampedMarkdown, { source: current.prompt === "" ? current.title : current.prompt })]
											}),
											current.tags !== void 0 && current.tags.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
												className: board_module_default.detailSection,
												"data-dsh-part": "tags",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("new.tags") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
													className: board_module_default.cardTags,
													children: current.tags.map((tag) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: board_module_default.cardTag,
														"data-tag-tone": tagTone(tag.name),
														"data-dsh-part": "tag-badge",
														"data-tag-hint": tag.promptPrefix === void 0 ? void 0 : tag.promptPrefix,
														title: tag.promptPrefix === void 0 ? tag.name : tag.promptPrefix,
														children: tag.name
													}, tag.name))
												})]
											}),
											current.attachments !== void 0 && current.attachments.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
												className: board_module_default.detailSection,
												children: [
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("detail.attachments") }),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
														className: board_module_default.attachmentList,
														children: current.attachments.map((attachment) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
															className: board_module_default.attachmentRow,
															children: [attachment.kind === "image" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("img", {
																className: board_module_default.attachmentThumb,
																src: attachmentImageUrl(attachment.attachmentId),
																alt: attachment.name
															}) : null, /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
																className: board_module_default.attachmentName,
																children: [attachment.name, /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
																	className: board_module_default.attachmentMeta,
																	children: [
																		" ",
																		formatAttachmentBytes(attachment.bytes),
																		attachment.kind === "image" && attachment.width !== void 0 && attachment.height !== void 0 ? ` · ${attachment.width}×${attachment.height}` : ""
																	]
																})]
															})]
														}, attachment.attachmentId))
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: board_module_default.detailMeta,
														children: t("detail.attachments.removeHint")
													})
												]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(SubtaskSection, {
												controller,
												task: current,
												pending,
												archived,
												snapshot
											}),
											current.freeze !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
												className: board_module_default.detailSection,
												"data-dsh-part": "freeze",
												children: [
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("detail.freeze") }),
													current.freeze.redacted === !0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: board_module_default.formError,
														children: t("detail.freeze.redacted")
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: board_module_default.detailText,
														children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: t("detail.freeze.goal") })
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
														className: board_module_default.promptBlock,
														children: current.freeze.goal
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: board_module_default.detailText,
														children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: t("detail.freeze.progress") })
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
														className: board_module_default.promptBlock,
														children: current.freeze.progress
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: board_module_default.detailText,
														children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: t("detail.freeze.next") })
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
														className: board_module_default.promptBlock,
														children: current.freeze.next
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: board_module_default.detailMeta,
														children: t("detail.freeze.frozenAt", { time: formatHostTimestamp(current.freeze.frozenAt, timeZone) })
													}),
													current.freeze.frozenBy !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: board_module_default.detailMeta,
														children: t("detail.freeze.frozenBy", { session: current.freeze.frozenBy })
													})
												]
											}),
											current.handover !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
												className: board_module_default.detailSection,
												"data-dsh-part": "handover",
												children: [
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("detail.handover") }),
													/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
														className: board_module_default.detailText,
														children: [
															t("new.workspace"),
															": ",
															current.handover.workspaceId ?? t("exec.workspace.recent"),
															" · ",
															t("new.agentPreset"),
															": ",
															current.handover.mode ?? t("exec.mode.inherit"),
															" · ",
															t("new.permission"),
															": ",
															current.handover.permission === void 0 ? t("exec.permission.default") : t(`exec.permission.${current.handover.permission}`)
														]
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: board_module_default.detailText,
														children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: t("detail.handover.references") })
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
														className: board_module_default.referenceList,
														children: current.handover.references.map((reference, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", {
															className: board_module_default.referenceRow,
															children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: reference })
														}, `${reference}-${index}`))
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: board_module_default.detailMeta,
														children: t("detail.handover.bundledAt", { time: formatHostTimestamp(current.handover.bundledAt, timeZone) })
													})
												]
											}),
											seats.detailSection({
												task: current,
												dispatch
											})
										]
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: board_module_default.detailColumn,
										"data-detail-column": "execution",
										children: [
											permissionPending && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
												className: board_module_default.detailSection,
												"data-dsh-part": "permission-gate",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
													className: board_module_default.formError,
													children: t("detail.permissionPending", { permission: t(`exec.permission.${current.handover?.permission ?? current.permission}`) })
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													className: board_module_default.primaryButton,
													disabled: pending,
													onClick: () => {
														controller.confirmPermission(current.id);
													},
													children: t("detail.permissionConfirm")
												})]
											}),
											current.permissionConfirmedAt !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
												className: board_module_default.detailMeta,
												children: t("detail.permissionConfirmed", { time: formatHostTimestamp(current.permissionConfirmedAt, timeZone) })
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: board_module_default.detailFolds,
												children: [!archived && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ExecutionSettingsSection, {
													controller,
													task: current,
													pending,
													executionOptions: snapshot.executionOptions,
													goalRunEnabled: snapshot.host?.goalRunEnabled === !0
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ScheduleSection, {
													controller,
													task: current,
													pending
												})] }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(FoldSection, {
													title: t("detail.execution"),
													summary: historySummary,
													children: current.executions.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: board_module_default.detailText,
														children: t("detail.noExecution")
													}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ExecutionLog, {
														executions: current.executions,
														timeZone,
														onOpenSession: (sessionId) => {
															controller.openSession(sessionId);
														}
													})
												})]
											}),
											!archived && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
												className: board_module_default.detailSection,
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("board.status") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ActionMenu, {
													label: t("detail.moveTo"),
													disabled: pending,
													items: MANUAL_STATUSES.map((status) => ({
														key: status,
														label: t(`status.move.${status}`),
														disabled: !canMoveTask(current, status),
														onSelect: () => {
															controller.moveTask(current.id, status);
														}
													}))
												})]
											})
										]
									})]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("footer", {
								className: board_module_default.detailFooter,
								children: [
									!archived && pending && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										className: board_module_default.detailMeta,
										children: [t("board.pending"), "…"]
									}),
									!archived && canEditTaskContent(current) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: board_module_default.ghostButton,
										disabled: pending,
										onClick: () => {
											setShowEdit(!0);
										},
										children: t("detail.edit")
									}),
									!archived && !canEditTaskContent(current) && !busy && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: board_module_default.ghostButton,
										disabled: pending,
										onClick: () => {
											setShowEditTags(!0);
										},
										children: t("detail.editTags")
									}),
									!archived && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: board_module_default.primaryButton,
										disabled: busy || pending,
										title: subtaskChildren.length > 0 ? subtaskDispatchNote(current, snapshot.tasks, subtaskDepthLimit) : void 0,
										onClick: () => {
											controller.rerunTask(current.id).then(() => {
												controller.getSnapshot().transportError === void 0 && controller.closeTask();
											});
										},
										children: current.executions.length === 0 ? t("detail.run") : t("detail.rerun")
									}),
									archived && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: board_module_default.primaryButton,
										disabled: pending,
										onClick: () => {
											controller.restoreTask(current.id);
										},
										children: t("detail.restore")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										className: `${board_module_default.detailMeta} ${board_module_default.detailStamp}`,
										children: [
											t("board.created"),
											" ",
											formatTime(current.createdAt, timeZone),
											archived && ` · ${t("detail.archivedAt", { time: formatTime(current.archivedAt, timeZone) })}`
										]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: board_module_default.dangerButton,
										disabled: pending,
										onClick: () => {
											setConfirmDelete(!0);
										},
										children: t("detail.delete")
									})
								]
							})
						]
					}),
					confirmPresence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ConfirmDialog, {
						title: t("delete.title"),
						message: t("delete.confirm", { name: current.title }),
						confirmLabel: t("delete.ok"),
						danger: !0,
						phase: confirmPresence.phase,
						onCancel: () => {
							setConfirmDelete(!1);
						},
						onConfirm: () => {
							setConfirmDelete(!1), controller.deleteTask(current.id);
						}
					}),
					editPresence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(EditTaskModal, {
						controller,
						task: current,
						phase: editPresence.phase,
						onClose: () => {
							setShowEdit(!1);
						}
					}),
					tagsPresence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(EditTagsModal, {
						controller,
						task: current,
						phase: tagsPresence.phase,
						onClose: () => {
							setShowEditTags(!1);
						}
					}),
					duplicatePresence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(NewTaskModal, {
						controller,
						initialTask: current,
						phase: duplicatePresence.phase,
						onClose: () => {
							setShowDuplicate(!1);
						},
						onDuplicateSuccess: async (sourceId) => {
							await controller.archiveTask(sourceId), controller.closeTask();
						}
					})
				]
			});
		}
		/** Browser storage key for explicit source-fold overrides. */
		let SOURCE_GROUP_FOLDS_KEY = "dsh.taskBoard.sourceGroupFolds.v1";
		function compareText(left, right) {
			let a = left.toLowerCase(), b = right.toLowerCase();
			return a < b ? -1 : a > b ? 1 : left < right ? -1 : +(left > right);
		}
		/** Group cards in their incoming order, then sort provider groups by full label. */
		function groupTasksBySource(tasks, selectors) {
			let groups = /* @__PURE__ */ new Map();
			for (let task of tasks) {
				let source;
				for (let selector of selectors) try {
					let candidate = selector(task);
					if (candidate === void 0) continue;
					let id = candidate.id.trim(), label = candidate.label.trim();
					if (id === "" || label === "") continue;
					source = {
						id,
						label
					};
					break;
				} catch {}
				let group = source ?? {
					id: "local",
					label: ""
				}, bucket = groups.get(group.id) ?? {
					...group,
					items: [],
					local: source === void 0
				};
				bucket.items.push(task), groups.set(group.id, bucket);
			}
			return [...groups.values()].sort((left, right) => left.local === right.local ? compareText(left.label, right.label) || compareText(left.id, right.id) : left.local ? 1 : -1);
		}
		/**
		* Whether a column's source split earns its own header row.
		*
		* One source is the ordinary case: every card in the column came from the same
		* place, so a header over it repeats the column it already sits in ("本地任务
		* 14") and, with only one group to fold, offers a fold that hides the whole
		* column behind a one-line summary. Two or more sources are the opposite: the
		* split is what tells the reader where the cards came from, so the header (and
		* with it the per-source fold) stays.
		*/
		function needsSourceGroupHeader(bucketCount) {
			return bucketCount > 1;
		}
		/** Compound key keeps a fold choice scoped to one column/view and one source. */
		function sourceGroupFoldKey(view, sourceId) {
			return `${view}:${sourceId}`;
		}
		/** Read explicit overrides; malformed or unavailable storage falls back to defaults. */
		function readSourceGroupFolds(storage) {
			try {
				let raw = storage?.getItem(SOURCE_GROUP_FOLDS_KEY);
				if (raw == null) return {};
				let parsed = JSON.parse(raw);
				if (typeof parsed != "object" || !parsed || Array.isArray(parsed)) return {};
				let result = Object.create(null);
				for (let [key, value] of Object.entries(parsed)) key !== "" && typeof value == "boolean" && (result[key] = value);
				return result;
			} catch {
				return {};
			}
		}
		/** Persist overrides; a storage failure only loses the preference. */
		function writeSourceGroupFolds(storage, folds) {
			try {
				storage?.setItem(SOURCE_GROUP_FOLDS_KEY, JSON.stringify(folds));
			} catch {}
		}
		/** Search always reveals matches; otherwise an override beats the column default. */
		function isSourceGroupFolded(folds, view, sourceId, searchActive) {
			return searchActive ? !1 : folds[sourceGroupFoldKey(view, sourceId)] ?? view === "done";
		}
		/**
		* Collect every string leaf of an opaque extension payload. The board does not
		* interpret provider data, but a provider's identifiers and labels should stay
		* searchable from the board's own filter, so the leaf strings join the haystack.
		*/
		function collectSearchLeaves(value, out) {
			if (typeof value == "string") out.push(value);
			else if (typeof value == "number" || typeof value == "boolean") out.push(String(value));
			else if (Array.isArray(value)) for (let item of value) collectSearchLeaves(item, out);
			else if (typeof value == "object" && value) for (let nested of Object.values(value)) collectSearchLeaves(nested, out);
		}
		/**
		* Case-insensitive title/description/tag/freeze-snapshot/provider-payload match.
		*
		* A leading `#` is dropped from the needle. Providers render their own
		* identifiers with that prefix (`#1758`) and the board attaches no meaning to
		* it: stripping it keeps the identifier searchable exactly as it is written on
		* screen, without the board learning any provider's vocabulary.
		*/
		function matchesFilter(task, filter) {
			let query = filter.trim().toLowerCase();
			if (query === "") return !0;
			let needle = query.startsWith("#") ? query.slice(1) : query, haystacks = [
				task.title,
				task.description,
				...(task.tags ?? []).map((tag) => tag.name)
			];
			if (task.freeze !== void 0 && haystacks.push(task.freeze.goal, task.freeze.progress, task.freeze.next), task.integrations !== void 0) {
				let leaves = [];
				collectSearchLeaves(task.integrations, leaves), haystacks.push(...leaves);
			}
			return haystacks.some((text) => text.toLowerCase().includes(needle));
		}
		/**
		* Whether a task carries every selected label (issue #1521). Multi-select is
		* conjunctive: adding a label narrows the board instead of widening it, which
		* is the only reading that keeps "工作" selected from dragging unrelated cards
		* back in when a second label is added.
		*/
		function matchesTagFilter(task, selected) {
			if (selected.length === 0) return !0;
			let names = new Set((task.tags ?? []).map((tag) => tag.name));
			return selected.every((name) => names.has(name));
		}
		/**
		* Memoized per-card adapter: with a stable `onOpen` from the board and an
		* immutable task record (only the changed card gets a new object ref), a card
		* re-renders only when its own task changes — not when a sibling card status,
		* the filter, or the selection moves.
		*/
		let MemoTaskCard = (0, react.memo)(function({ task, pending, timeZone, onOpen, onOpenSession, compact, subtaskCount, isSubtask, subtasksDone, subtasksRunning, subtasksFailed }) {
			let onClick = (0, react.useCallback)(() => {
				onOpen(task.id);
			}, [task.id, onOpen]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TaskCard, {
				task,
				pending,
				timeZone,
				onClick,
				onOpenSession,
				compact,
				subtaskCount,
				isSubtask,
				subtasksDone,
				subtasksRunning,
				subtasksFailed
			});
		}), GROUPED_COLUMNS = ["done", "failed"];
		/** Board component; subscribes to the controller snapshot. */
		function TaskBoard({ controller }) {
			let [snapshot, setSnapshot] = (0, react.useState)(controller.getSnapshot());
			(0, react.useEffect)(() => controller.subscribe(() => setSnapshot(controller.getSnapshot())), [controller]);
			let [filter, setFilter] = (0, react.useState)(""), [tagFilter, setTagFilter] = (0, react.useState)([]), [hideSubtasks, setHideSubtasks] = (0, react.useState)(!0), [compactColumns, setCompactColumns] = (0, react.useState)(() => readCompactColumns(globalThis.localStorage)), [sourceFolds, setSourceFolds] = (0, react.useState)(() => readSourceGroupFolds(globalThis.localStorage)), [unfolded, setUnfolded] = (0, react.useState)([]), [showNew, setShowNew] = (0, react.useState)(!1), [showTagManager, setShowTagManager] = (0, react.useState)(!1), [projectId, setProjectId] = (0, react.useState)(""), [showNewProject, setShowNewProject] = (0, react.useState)(!1), [newProjectPath, setNewProjectPath] = (0, react.useState)(""), [newProjectError, setNewProjectError] = (0, react.useState)(void 0), [newProjectPending, setNewProjectPending] = (0, react.useState)(!1), selected = selectedTaskOf(snapshot), archiveView = snapshot.archiveView, detailPresence = usePresence(selected !== void 0), lastDetail = (0, react.useRef)(void 0);
			(0, react.useEffect)(() => {
				selected !== void 0 && (lastDetail.current = selected);
			}, [selected]);
			let detailTask = selected ?? lastDetail.current, newTaskPresence = usePresence(showNew), tagManagerPresence = usePresence(showTagManager), knownTags = collectKnownTags(snapshot.tasks), onBoard = snapshot.tasks.filter((task) => task.hidden === !0 || !(snapshot.visibility ?? []).every((predicate) => predicate(task)) ? !1 : archiveView ? task.archivedAt !== void 0 : task.archivedAt === void 0), subtaskCounts = /* @__PURE__ */ new Map(), subtaskRollup = /* @__PURE__ */ new Map();
			for (let task of onBoard) {
				if (task.parentId === void 0) continue;
				subtaskCounts.set(task.parentId, (subtaskCounts.get(task.parentId) ?? 0) + 1);
				let rollup = subtaskRollup.get(task.parentId) ?? {
					done: 0,
					running: 0,
					failed: 0
				};
				hasOpenExecution(task) ? rollup.running += 1 : task.status === "done" ? rollup.done += 1 : task.status === "failed" && (rollup.failed += 1), subtaskRollup.set(task.parentId, rollup);
			}
			let hasSubtasks = subtaskCounts.size > 0, searchActive = filter.trim() !== "" || tagFilter.length > 0, hidingSubtasks = hideSubtasks && !searchActive, visible = onBoard.filter((task) => (projectId === "" || task.workspaceId === projectId) && (!hidingSubtasks || task.parentId === void 0) && matchesFilter(task, filter) && matchesTagFilter(task, tagFilter)), projects = snapshot.executionOptions.workspaces, canCreateProject = snapshot.canCreateWorkspace === !0, submitNewProject = async () => {
				let path = newProjectPath.trim();
				if (path !== "") {
					setNewProjectPending(!0), setNewProjectError(void 0);
					try {
						let created = await controller.createWorkspace(path);
						setProjectId(created.workspaceId), setShowNewProject(!1), setNewProjectPath("");
					} catch (error) {
						setNewProjectError(error instanceof Error ? error.message : String(error));
					} finally {
						setNewProjectPending(!1);
					}
				}
			}, toggleTag = (0, react.useCallback)((name) => {
				setTagFilter((current) => current.includes(name) ? current.filter((entry) => entry !== name) : [...current, name]);
			}, []), openTask = (0, react.useCallback)((id) => {
				controller.openTask(id);
			}, [controller]), openSession = (0, react.useCallback)((sessionId) => {
				controller.openSession(sessionId);
			}, [controller]), toggleCompact = (0, react.useCallback)((status) => {
				setCompactColumns((current) => {
					let next = current.includes(status) ? current.filter((entry) => entry !== status) : [...current, status];
					return writeCompactColumns(globalThis.localStorage, next), next;
				});
			}, []), timeZone = snapshot.host?.scheduler.timeZone, archivedCount = snapshot.tasks.filter((task) => task.archivedAt !== void 0).length, tagFilterLabel = t("board.tagFilter"), tagFilterTitle = tagFilter.length > 0 ? `${tagFilterLabel} (${tagFilter.length})` : tagFilterLabel, archiveLabel = archiveView ? t("board.backToBoard") : t("board.archiveView", { count: String(archivedCount) }), subtaskLabel = t(hidingSubtasks ? "board.showSubtasks" : "board.hideSubtasks"), now = Date.now(), renderCard = (task, compact) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MemoTaskCard, {
				task,
				pending: snapshot.pendingTaskIds.includes(task.id),
				timeZone,
				onOpen: openTask,
				onOpenSession: openSession,
				compact,
				subtaskCount: subtaskCounts.get(task.id) ?? 0,
				isSubtask: task.parentId !== void 0,
				subtasksDone: subtaskRollup.get(task.id)?.done ?? 0,
				subtasksRunning: subtaskRollup.get(task.id)?.running ?? 0,
				subtasksFailed: subtaskRollup.get(task.id)?.failed ?? 0
			}, task.id), renderRecencyGroups = (foldScope, tasks, compact, archived) => {
				let buckets = groupByRecency(tasks, (task) => cardTimeline(task, archived).at, now, timeZone), foldable = !searchActive && tasks.length > 30 && buckets.length > 1, open = unfolded.includes(foldScope);
				return buckets.map((bucket) => {
					let folded = foldable && bucket.group === buckets[buckets.length - 1].group && !open;
					return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: board_module_default.cardGroup,
						"data-dsh-part": "card-group",
						"data-group": bucket.group,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: board_module_default.cardGroupHeader,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t(RECENCY_KEY[bucket.group]) }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.cardGroupCount,
									children: bucket.items.length
								}),
								foldable && bucket.group === buckets[buckets.length - 1].group && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: board_module_default.linkButton,
									"data-dsh-part": "card-group-toggle",
									"aria-expanded": !folded,
									onClick: () => {
										setUnfolded((current) => current.includes(foldScope) ? current.filter((entry) => entry !== foldScope) : [...current, foldScope]);
									},
									children: folded ? t("board.group.expand", { count: String(bucket.items.length) }) : t("board.group.collapse")
								})
							]
						}), !folded && bucket.items.map((task) => renderCard(task, compact))]
					}, bucket.group);
				});
			}, renderSourceGroups = (view, tasks, compact, archived) => {
				let recency = archived || GROUPED_COLUMNS.includes(view), buckets = groupTasksBySource(tasks, snapshot.grouping ?? []), body = (bucket) => recency ? renderRecencyGroups(sourceGroupFoldKey(view, bucket.id), bucket.items, compact, archived) : bucket.items.map((task) => renderCard(task, compact)), [first] = buckets;
				return first === void 0 ? null : needsSourceGroupHeader(buckets.length) ? buckets.map((bucket) => {
					let foldKey = sourceGroupFoldKey(view, bucket.id), folded = isSourceGroupFolded(sourceFolds, view, bucket.id, searchActive), label = bucket.local ? t("board.source.local") : bucket.label;
					return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: `${board_module_default.cardGroup} ${board_module_default.sourceGroup}`,
						"data-dsh-part": "card-group",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: `${board_module_default.cardGroupHeader} ${board_module_default.sourceGroupHeader}`,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.sourceGroupLabel,
									children: label
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.cardGroupCount,
									children: bucket.items.length
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: board_module_default.linkButton,
									"data-dsh-part": "card-group-toggle",
									"aria-expanded": !folded,
									disabled: searchActive,
									onClick: () => {
										setSourceFolds((current) => {
											let next = {
												...current,
												[foldKey]: !isSourceGroupFolded(current, view, bucket.id, !1)
											};
											return writeSourceGroupFolds(globalThis.localStorage, next), next;
										});
									},
									children: folded ? t("board.group.expand", { count: String(bucket.items.length) }) : t("board.group.collapse")
								})
							]
						}), !folded && body(bucket)]
					}, bucket.id);
				}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(react.Fragment, { children: body(first) }, first.id);
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: board_module_default.board,
				"data-dsh-taskboard-board": "",
				"data-dsh-plugin": "task-board",
				"data-dsh-toolbar-layout": "compact",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
						className: board_module_default.boardHeader,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: `${board_module_default.ghostButton} ${board_module_default.backButton}`,
								"data-dsh-center-view-back": "",
								"aria-label": t("board.close"),
								title: t("board.close"),
								onClick: () => {
									controller.closeBoard();
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconChevronLeft, { size: 15 }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.toolLabel,
									children: t("board.close")
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
								className: board_module_default.boardTitle,
								children: t("board.title")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: board_module_default.boardTools,
								"data-dsh-part": "board-toolbar",
								children: [
									(projects.length > 0 || canCreateProject) && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
										className: board_module_default.projectFilter,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: board_module_default.projectFilterLabel,
											children: t("board.project")
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
											className: board_module_default.select,
											"data-dsh-part": "project-filter",
											value: projectId,
											"aria-label": t("board.project"),
											onChange: (event) => {
												let value = event.target.value;
												value === "__dsh_new_project__" ? (setNewProjectError(void 0), setShowNewProject(!0)) : setProjectId(value);
											},
											children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
													value: "",
													children: t("board.projectAll")
												}),
												projects.map((project) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
													value: project.workspaceId,
													children: project.title
												}, project.workspaceId)),
												canCreateProject && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
													value: "__dsh_new_project__",
													children: t("board.projectNew")
												})
											]
										})]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										className: board_module_default.search,
										type: "search",
										placeholder: t("board.search"),
										value: filter,
										onChange: (event) => {
											setFilter(event.target.value);
										},
										"aria-label": t("board.search")
									}),
									!archiveView && knownTags.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("details", {
										className: board_module_default.toolbarTagFilter,
										"data-dsh-part": "tag-filter",
										"data-active": tagFilter.length > 0 ? "true" : void 0,
										onKeyDown: (event) => {
											event.key === "Escape" && (event.currentTarget.open = !1, event.currentTarget.querySelector("summary")?.focus());
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("summary", {
											"aria-label": tagFilterTitle,
											title: tagFilterTitle,
											children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: board_module_default.toolGlyph,
													children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconTag, { size: 16 })
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: board_module_default.toolLabel,
													children: tagFilterTitle
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: board_module_default.toolbarTagChevron,
													children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconChevronLeft, { size: 12 })
												})
											]
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: board_module_default.toolbarTagOptions,
											children: [
												knownTags.map((tag) => {
													let active = tagFilter.includes(tag.name);
													return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
														type: "button",
														className: board_module_default.tagChip,
														"data-dsh-part": "tag-chip",
														"data-tag-tone": tagTone(tag.name),
														"data-active": active ? "true" : void 0,
														"aria-pressed": active,
														title: tag.promptPrefix === void 0 ? tag.name : tag.promptPrefix,
														onClick: () => {
															toggleTag(tag.name);
														},
														children: tag.name
													}, tag.name);
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													className: board_module_default.linkButton,
													"data-dsh-part": "tag-manage",
													onClick: () => {
														setShowTagManager(!0);
													},
													children: t("board.tagManage")
												}),
												tagFilter.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													className: board_module_default.linkButton,
													onClick: () => {
														setTagFilter([]);
													},
													children: t("board.tagFilterClear")
												})
											]
										})]
									}),
									hasSubtasks && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
										type: "button",
										className: board_module_default.ghostButton,
										"data-dsh-part": "subtask-filter",
										"data-active": hidingSubtasks ? "true" : void 0,
										"aria-pressed": hidingSubtasks,
										"aria-label": subtaskLabel,
										title: t("board.subtaskFilterHint"),
										onClick: () => {
											setHideSubtasks((value) => !value);
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: board_module_default.toolGlyph,
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconSubtasks, { size: 16 })
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: board_module_default.toolLabel,
											children: subtaskLabel
										})]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
										type: "button",
										className: board_module_default.ghostButton,
										"data-active": archiveView ? "true" : void 0,
										"aria-pressed": archiveView,
										"aria-label": archiveLabel,
										title: archiveLabel,
										onClick: () => {
											controller.toggleArchiveView();
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: board_module_default.toolGlyph,
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconArchive, { size: 16 })
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: board_module_default.toolLabel,
											children: archiveLabel
										})]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
										type: "button",
										className: board_module_default.primaryButton,
										"aria-label": t("board.new"),
										title: t("board.new"),
										onClick: () => {
											setShowNew(!0);
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconPlus, { size: 15 }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: board_module_default.toolLabel,
											children: t("board.new")
										})]
									})
								]
							})
						]
					}),
					showNewProject && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: board_module_default.projectDialog,
						"data-dsh-part": "project-dialog",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: board_module_default.field,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.fieldLabel,
									children: t("board.projectNewPath")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									className: board_module_default.input,
									value: newProjectPath,
									placeholder: t("board.projectNewPathPlaceholder"),
									spellCheck: !1,
									onChange: (event) => {
										setNewProjectPath(event.target.value), setNewProjectError(void 0);
									}
								})]
							}),
							newProjectError !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: board_module_default.formError,
								children: t("board.projectCreateFailed", { error: newProjectError })
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: board_module_default.projectDialogActions,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: board_module_default.ghostButton,
									onClick: () => {
										setShowNewProject(!1), setNewProjectError(void 0);
									},
									children: t("new.cancel")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: board_module_default.primaryButton,
									disabled: newProjectPending || newProjectPath.trim() === "",
									onClick: () => {
										submitNewProject();
									},
									children: t("board.projectCreate")
								})]
							})
						]
					}),
					snapshot.transportError !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: board_module_default.formError,
						children: [
							t("board.hostError", { error: snapshot.transportError }),
							" ",
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: board_module_default.linkButton,
								onClick: () => {
									controller.retryHostSync();
								},
								children: t("board.retryHost")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: board_module_default.columns,
						children: archiveView ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							className: board_module_default.column,
							"data-status": "archived",
							"data-dsh-part": "column",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
								className: board_module_default.columnHeader,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
									className: board_module_default.columnTitle,
									children: t("board.archive")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: board_module_default.columnCount,
									children: visible.length
								})]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: board_module_default.cards,
								children: [renderSourceGroups("archived", visible, !1, !0), visible.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: board_module_default.columnEmpty,
									children: tagFilter.length > 0 ? t("board.tagEmpty") : t("archive.empty")
								})]
							})]
						}) : COLUMNS.map((column) => {
							let tasks = visible.filter((task) => task.status === column.status), isManualDropTarget = MANUAL_STATUSES.includes(column.status), compact = compactColumns.includes(column.status);
							return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
								className: board_module_default.column,
								"data-status": column.status,
								"data-dsh-part": "column",
								onDragOver: isManualDropTarget ? (event) => {
									event.preventDefault(), event.dataTransfer.dropEffect = "move";
								} : void 0,
								onDrop: isManualDropTarget ? (event) => {
									event.preventDefault();
									let taskId = event.dataTransfer.getData("text/plain");
									if (!taskId) return;
									let dropped = snapshot.tasks.find((t) => t.id === taskId);
									dropped && canMoveTask(dropped, column.status) && controller.moveTask(taskId, column.status);
								} : void 0,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
									className: board_module_default.columnHeader,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: board_module_default.statusDot,
											"data-status": column.status,
											"aria-hidden": "true"
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
											className: board_module_default.columnTitle,
											children: t(STATUS_KEY[column.status])
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: board_module_default.columnCount,
											children: tasks.length
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: board_module_default.densityToggle,
											"data-dsh-part": "density-toggle",
											"data-active": compact ? "true" : void 0,
											"aria-pressed": compact,
											title: t(compact ? "board.density.comfortable" : "board.density.compact"),
											"aria-label": t(compact ? "board.density.comfortable" : "board.density.compact"),
											onClick: () => {
												toggleCompact(column.status);
											},
											children: compact ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconExpandRows, { size: 13 }) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconCompactRows, { size: 13 })
										})
									]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: board_module_default.cards,
									children: [renderSourceGroups(column.status, tasks, compact, !1), tasks.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: board_module_default.columnEmpty,
										children: tagFilter.length > 0 ? t("board.tagEmpty") : t("board.empty")
									})]
								})]
							}, column.status);
						})
					}),
					detailTask !== void 0 && detailPresence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TaskDetail, {
						controller,
						task: detailTask,
						phase: detailPresence.phase
					}),
					newTaskPresence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(NewTaskModal, {
						controller,
						...projectId === "" ? {} : { defaultWorkspaceId: projectId },
						onClose: () => {
							setShowNew(!1);
						},
						phase: newTaskPresence.phase
					}),
					tagManagerPresence.mounted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TagManagerModal, {
						controller,
						onClose: () => {
							setShowTagManager(!1);
						},
						phase: tagManagerPresence.phase
					})
				]
			});
		}
		/**
		* The sidebar row glyph the shell asks for at its own size and active state.
		* The shell owns the button, label, tooltip and rail geometry; this component
		* draws only the glyph, like every other panel row.
		*
		* The glyph carries `data-dsh-panel-entry` because it is the only DOM the
		* panel's own code owns inside that shell-owned row: the L2 contract (skins)
		* resolves which row belongs to which plugin through it, since the shell
		* stamps no per-entry hook of its own (see contracts/semantic-attrs-v1.md).
		* @param props - the shell's icon share: square edge and selection state.
		* @returns the decorative board glyph.
		*/
		function TaskBoardPanelIcon({ size }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				"data-dsh-panel-entry": TASK_BOARD_PANEL_ID,
				viewBox: "0 0 16 16",
				width: size,
				height: size,
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.3",
				strokeLinecap: "round",
				strokeLinejoin: "round",
				"aria-hidden": "true",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
					x: "2",
					y: "2.5",
					width: "12",
					height: "11",
					rx: "1.5"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M2 6.5h12M6.5 6.5v7" })]
			});
		}
		/**
		* The main-slot page. The layout mounts it only while the board is the selected
		* panel, so the conversation keeps the center column untouched the rest of the
		* time; the wrapper carries the pinned `data-dsh-taskboard-view` semantic
		* anchor (L2 contract, skins) and the container query context the board's
		* responsive rules read.
		* @param props - the framework main-slot share plus this entry's injected face.
		* @returns the board page.
		*/
		let TASK_BOARD_TAB_ID = `${TASK_BOARD_PANEL_ID}:sidebar-right`;
		/**
		* The same board page rendered inside a Session-scoped right-sidebar tab.
		* `useTabInfo` comes from the public keyed slot contract; it keeps hidden
		* Session bodies cheap while preserving the controller and tab state.
		*/
		function TaskBoardSidebarPanel({ controller, useTabInfo, renderSlot }) {
			let visible = (useTabInfo?.())?.tab.visible ?? !0;
			return (0, react.useEffect)(() => {
				visible && controller.refreshHostState();
			}, [controller, visible]), visible ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TaskBoardPanel, {
				controller,
				renderSlot
			}) : null;
		}
		function TaskBoardPanel({ controller, renderSlot }) {
			let seats = (0, react.useMemo)(() => seatsFromRenderSlot(renderSlot), [renderSlot]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: board_module_default.panel,
				"data-dsh-taskboard-view": "",
				"data-dsh-plugin": "task-board",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TaskBoardSeatsProvider, {
					value: seats,
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TaskBoard, { controller })
				})
			});
		}
		/**
		* Register the board's sidebar row and center-column page.
		*
		* Both seats are declared by shell plugins this package does not depend on at
		* runtime, so each registration is wrapped in `ctx.slots.inject`: the callback
		* runs only after the owning entry declares the seat, and a shell that never
		* declares it leaves the board simply absent instead of failing boot.
		* @param ctx - client root context (services: slots).
		* @param controller - the board controller the page and the row drive.
		* @returns disposer releasing both registrations.
		*/
		function registerTaskBoardSidebarPanel(ctx, controller) {
			let optionalInject = ctx.inject;
			if (optionalInject === void 0) return () => {};
			let scope = optionalInject.call(ctx, ["sidebarRightTabs"], (inner) => {
				let tabs = inner.get("sidebarRightTabs");
				if (tabs === void 0) return;
				let releaseType = tabs.register({
					id: TASK_BOARD_TAB_ID,
					kind: "task-board",
					keepMounted: !0,
					title: () => t("board.title"),
					guide: [{
						id: TASK_BOARD_TAB_ID,
						order: 25,
						title: () => t("entry.label"),
						description: () => t("entry.description"),
						icon: TaskBoardPanelIcon
					}]
				}), releaseBody = ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register({
					name: "sidebar.right.pane.tab",
					key: TASK_BOARD_TAB_ID,
					children: {
						"task-board.detail.section": {
							kind: "list",
							scope: "root"
						},
						"task-board.card.decoration": {
							kind: "list",
							scope: "root"
						}
					},
					inject: () => ({ controller })
				}, TaskBoardSidebarPanel));
				return () => {
					releaseBody?.(), releaseType?.();
				};
			});
			return () => {
				scope?.dispose?.();
			};
		}
		function registerTaskBoardPanel(ctx, controller) {
			let slots = ctx.slots, disposers = [];
			return disposers.push(slots.inject("sidebar.panellist", () => slots.register({
				name: "sidebar.panellist",
				id: TASK_BOARD_PANEL_ID,
				order: 20,
				label: () => t("entry.label")
			}, TaskBoardPanelIcon))), disposers.push(slots.inject("main", () => slots.register({
				name: "main",
				key: TASK_BOARD_PANEL_ID,
				children: {
					"task-board.detail.section": {
						kind: "list",
						scope: "root"
					},
					"task-board.card.decoration": {
						kind: "list",
						scope: "root"
					}
				},
				inject: () => ({ controller })
			}, TaskBoardPanel))), () => {
				for (let dispose of disposers.splice(0)) dispose();
			};
		}
		// src/client/settings-card.module.css
		let tagId$1 = "task-board:src/client/settings-card.module.css";
		if (typeof document < "u" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$1) + "]") === null) {
			let tag = document.createElement("style");
			tag.setAttribute("data-plugin-css", tagId$1), tag.textContent = ".KApx_W_card{--settings-card-radius:12px;--settings-card-header-pad:16px;--settings-card-header-gap:13px;--settings-card-title-size:15px;--settings-card-description-size:13px;--settings-card-body-inset:16px;--settings-card-motion:.18s;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:var(--settings-card-radius);list-style:none;transition:border-color .16s,background .16s}.KApx_W_card:hover{border-color:var(--dsw-alias-label-dimmed)}.KApx_W_cardOpen{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-label-dimmed)}.KApx_W_cardNested{--settings-card-radius:10px;--settings-card-header-pad:10px 12px;--settings-card-header-gap:10px;--settings-card-title-size:13px;--settings-card-description-size:12px;--settings-card-body-inset:12px}.KApx_W_cardNested .KApx_W_description{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}.KApx_W_header{appearance:none;box-sizing:border-box;width:100%;font:inherit;color:inherit;text-align:left;cursor:pointer;border-radius:var(--settings-card-radius);align-items:center;gap:var(--settings-card-header-gap);padding:var(--settings-card-header-pad);background:0 0;border:0;display:flex}.KApx_W_header:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}.KApx_W_headerStatic{box-sizing:border-box;border-radius:var(--settings-card-radius);align-items:center;gap:var(--settings-card-header-gap);width:100%;padding:var(--settings-card-header-pad);display:flex}.KApx_W_headText{flex-direction:column;flex:1;gap:4px;min-width:0;display:flex}.KApx_W_mark{background:var(--dsw-alias-bg-module-platform);width:34px;height:34px;color:var(--dsw-alias-label-secondary);border-radius:10px;flex:none;place-items:center;transition:color .16s;display:grid}.KApx_W_header:hover .KApx_W_mark,.KApx_W_cardOpen .KApx_W_mark{color:var(--dsw-alias-label-primary)}.KApx_W_name{color:var(--dsw-alias-label-primary);font-size:var(--settings-card-title-size);font-weight:600;line-height:1.4}.KApx_W_description{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}.KApx_W_headerAction{flex:none;align-items:center;display:inline-flex}.KApx_W_chevron{color:var(--dsw-alias-label-tertiary);flex:none;width:16px;height:16px;transition:transform .16s,color .16s}.KApx_W_header:hover .KApx_W_chevron{color:var(--dsw-alias-label-secondary)}.KApx_W_chevronOpen{transform:rotate(180deg)}.KApx_W_disclosure{opacity:0;transition:grid-template-rows var(--settings-card-motion) ease, opacity var(--settings-card-motion) ease;grid-template-rows:0fr;display:grid}.KApx_W_disclosure[data-state=collapsed],.KApx_W_disclosure[data-state=entering],.KApx_W_disclosure[data-state=closing]{overflow:hidden}.KApx_W_disclosure[data-state=entering],.KApx_W_disclosure[data-state=shown]{opacity:1;grid-template-rows:1fr}.KApx_W_disclosure>.KApx_W_body{min-height:0}.KApx_W_body{border-top:1px solid var(--dsw-alias-border-l2);margin:0 var(--settings-card-body-inset);padding-bottom:8px;container:KApx_W_settings-card/inline-size}.KApx_W_readOnly{color:var(--dsw-alias-label-secondary);margin:12px 0 0;font-size:12px;line-height:1.5}.KApx_W_notExposed{color:var(--dsw-alias-state-warn-primary);margin:12px 0 0;font-size:12px;line-height:1.5}.KApx_W_failed{color:var(--dsw-alias-state-error-primary,#b42318);overflow-wrap:anywhere;margin:8px 0 4px;font-size:12px;line-height:18px}.KApx_W_field{grid-template-columns:minmax(0,1fr) fit-content(50%);grid-template-areas:\"KApx_W_head KApx_W_control\"\"KApx_W_hint KApx_W_control\";align-items:center;gap:4px 24px;padding:16px 0;display:grid}.KApx_W_field>.KApx_W_head{grid-area:KApx_W_head}.KApx_W_field>:is(.KApx_W_hint,.KApx_W_invalid){grid-area:KApx_W_hint}.KApx_W_field>:not(.KApx_W_head,.KApx_W_hint,.KApx_W_invalid){grid-area:KApx_W_control;justify-self:end;max-width:100%}.KApx_W_field+.KApx_W_field{border-top:1px solid var(--dsw-alias-border-l2)}.KApx_W_head{align-items:center;gap:8px;display:flex}.KApx_W_label{min-width:0;color:var(--dsw-alias-label-primary);flex:1;font-size:14px;font-weight:400;line-height:22px}.KApx_W_badges{align-items:center;gap:8px;display:inline-flex}.KApx_W_badge{white-space:nowrap;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);border-radius:999px;padding:1px 8px;font-size:11px;font-weight:500;line-height:17px}.KApx_W_reset{font:inherit;color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:none;padding:0;font-size:12px;line-height:1.5}.KApx_W_reset:hover:not(:disabled){color:var(--dsw-alias-label-primary)}.KApx_W_reset:disabled{cursor:default}.KApx_W_reset:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}.KApx_W_segmentGroup{background:color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent);border-radius:8px;flex-wrap:wrap;align-items:center;gap:2px;padding:2px;display:inline-flex;position:relative}.KApx_W_segment{appearance:none;color:var(--dsw-alias-label-secondary);font:inherit;white-space:nowrap;cursor:pointer;background:0 0;border:0;border-radius:7px;margin:0;padding:3px 12px;font-size:13px;font-weight:500;line-height:18px;transition:background-color .12s,color .12s}.KApx_W_segment:hover:not(:disabled):not([data-active]){color:var(--dsw-alias-label-primary)}.KApx_W_segmentGroup:not([data-pill])>.KApx_W_segment[data-active],.KApx_W_segmentGroup[data-pill]:before{background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-3));box-shadow:0 1px 2px #14141314}body[data-ds-dark-theme] .KApx_W_segmentGroup:not([data-pill])>.KApx_W_segment[data-active],body[data-ds-dark-theme] .KApx_W_segmentGroup[data-pill]:before{box-shadow:none;background:#ffffff24}.KApx_W_segment[data-active]{color:var(--dsw-alias-label-primary)}.KApx_W_segmentGroup[data-pill]:before{content:\"\";width:var(--segment-pill-w,0px);height:var(--segment-pill-h,0px);transform:translate(var(--segment-pill-x,0px), var(--segment-pill-y,0px));pointer-events:none;border-radius:7px;transition:transform .24s cubic-bezier(.22,.61,.36,1),width .24s cubic-bezier(.22,.61,.36,1),height .24s cubic-bezier(.22,.61,.36,1);position:absolute;top:0;left:0}.KApx_W_segmentGroup>*{z-index:1;position:relative}.KApx_W_segment:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}.KApx_W_segment:disabled{cursor:not-allowed;opacity:.45}.KApx_W_segmentGroup[data-pill]:has(>.KApx_W_segment:disabled):before{opacity:.45}.KApx_W_input,.KApx_W_select{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);height:34px;font:inherit;color:var(--dsw-alias-label-primary);border-radius:8px;padding:0 12px;font-size:13px;line-height:1.5}.KApx_W_input:focus-visible,.KApx_W_select:focus-visible{border-color:var(--dsw-alias-brand-primary);outline:none}.KApx_W_input:disabled,.KApx_W_select:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}.KApx_W_inputInvalid{border:1px solid var(--dsw-alias-state-error-primary,#b42318);background:var(--dsw-alias-bg-layer-3);height:34px;font:inherit;color:var(--dsw-alias-label-primary);border-radius:8px;padding:0 12px;font-size:13px;line-height:1.5}.KApx_W_inputInvalid:focus-visible{outline:2px solid var(--dsw-alias-state-error-primary,#b42318);outline-offset:1px;border-color:var(--dsw-alias-state-error-primary,#b42318)}.KApx_W_field>:is(.KApx_W_input,.KApx_W_inputInvalid,.KApx_W_select,.KApx_W_selectWrap,.KApx_W_rangeAnchor){box-sizing:border-box;width:220px}.KApx_W_rangeAnchor>:is(.KApx_W_input,.KApx_W_inputInvalid){box-sizing:border-box;width:100%}@container KApx_W_settings-card (width<=440px){.KApx_W_field{grid-template-columns:minmax(0,1fr);grid-template-areas:\"KApx_W_head\"\"KApx_W_hint\"\"KApx_W_control\";row-gap:8px}.KApx_W_field>:not(.KApx_W_head,.KApx_W_hint,.KApx_W_invalid){justify-self:start}.KApx_W_field>:is(.KApx_W_input,.KApx_W_inputInvalid,.KApx_W_select,.KApx_W_selectWrap,.KApx_W_rangeAnchor){justify-self:stretch;width:auto}}.KApx_W_selectWrap{position:relative}.KApx_W_selectButton{appearance:none;text-align:left;cursor:pointer;justify-content:space-between;align-items:center;gap:8px;width:100%;display:flex}.KApx_W_selectLabel{text-overflow:ellipsis;white-space:nowrap;min-width:0;overflow:hidden}.KApx_W_selectChevron{color:var(--dsw-alias-label-tertiary);flex:none;transition:transform .16s}.KApx_W_selectChevronOpen{transform:rotate(180deg)}.KApx_W_selectPopup{z-index:40;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);max-height:240px;box-shadow:0 8px 24px var(--dsw-alias-bg-mask-2);opacity:0;border-radius:8px;flex-direction:column;padding:4px;transition:opacity .1s,transform .1s;display:flex;position:absolute;top:calc(100% + 4px);left:0;right:0;overflow-y:auto;transform:translateY(-4px)}.KApx_W_selectPopupOpen{opacity:1;transform:none}.KApx_W_selectPopupClose{opacity:0;pointer-events:none;transform:translateY(-4px)}.KApx_W_rangeAnchor{display:inline-flex;position:relative}.KApx_W_rangeBubble{z-index:40;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);width:220px;box-shadow:0 8px 24px var(--dsw-alias-bg-mask-2);opacity:0;visibility:hidden;border-radius:10px;padding:10px 12px 6px;transition:opacity .12s,transform .12s,visibility 0s linear .12s;position:absolute;right:0}.KApx_W_rangeBubble[data-side=above]{bottom:calc(100% + 6px);transform:translateY(4px)}.KApx_W_rangeBubble[data-side=below]{top:calc(100% + 6px);transform:translateY(-4px)}.KApx_W_rangeBubble[data-open]{opacity:1;visibility:visible;transition:opacity .12s,transform .12s,visibility;transform:none}.KApx_W_rangeSlider{appearance:none;cursor:pointer;background:0 0;width:100%;height:18px;margin:0;display:block}.KApx_W_rangeSlider::-webkit-slider-runnable-track{background:linear-gradient(to right, var(--dsw-alias-brand-primary) var(--range-fill,0%), color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent) var(--range-fill,0%));border-radius:999px;height:4px}.KApx_W_rangeSlider::-moz-range-track{background:color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent);border-radius:999px;height:4px}.KApx_W_rangeSlider::-moz-range-progress{background:var(--dsw-alias-brand-primary);border-radius:999px;height:4px}.KApx_W_rangeSlider::-webkit-slider-thumb{appearance:none;background:#fff;border:0;border-radius:50%;width:14px;height:14px;margin-top:-5px;transition:transform .12s;box-shadow:0 0 0 1px #0000001f,0 1px 3px #00000040}.KApx_W_rangeSlider::-moz-range-thumb{background:#fff;border:0;border-radius:50%;width:14px;height:14px;box-shadow:0 0 0 1px #0000001f,0 1px 3px #00000040}.KApx_W_rangeSlider:active::-webkit-slider-thumb{transform:scale(1.15)}.KApx_W_rangeSlider:focus-visible{outline:none}.KApx_W_rangeSlider:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 2px var(--dsw-alias-brand-primary)}.KApx_W_rangeSlider:disabled{cursor:not-allowed}.KApx_W_rangeEnds{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;justify-content:space-between;margin-top:2px;font-size:11px;line-height:16px;display:flex}.KApx_W_selectOption{color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap;text-overflow:ellipsis;border-radius:6px;flex-shrink:0;padding:6px 10px;font-size:13px;line-height:1.5;overflow:hidden}.KApx_W_selectOption:hover,.KApx_W_selectOptionActive{background:var(--dsw-alias-interactive-bg-hover)}.KApx_W_selectOptionSelected{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);font-weight:500}.KApx_W_invalid{color:var(--dsw-alias-state-error-primary,#b42318);margin:0;font-size:12px;line-height:18px}.KApx_W_hint{color:var(--dsw-alias-label-secondary);margin:0;font-size:12px;line-height:18px}.KApx_W_toggle{appearance:none;cursor:pointer;font:inherit;background:0 0;border:0;border-radius:999px;align-items:center;margin:0;padding:0;display:inline-flex}.KApx_W_toggleTrack{background:var(--dsw-alias-label-dimmed);border-radius:999px;flex:none;width:36px;height:20px;transition:background-color .18s;position:relative}.KApx_W_toggleThumb{--toggle-travel:16px;--toggle-overshoot:1px;background:var(--dsw-alias-bg-layer-3);border-radius:50%;width:16px;height:16px;transition:translate .18s;position:absolute;top:2px;left:2px;translate:0;box-shadow:0 1px 2px #1414132e}.KApx_W_toggle[aria-checked=true] .KApx_W_toggleTrack{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-label-primary))}.KApx_W_toggle[aria-checked=true] .KApx_W_toggleThumb{translate:var(--toggle-travel) 0;background:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-layer-3))}.KApx_W_toggle[data-moved][aria-checked=true] .KApx_W_toggleThumb{animation:.35s cubic-bezier(.34,1.45,.64,1) both KApx_W_toggle-on}.KApx_W_toggle[data-moved][aria-checked=false] .KApx_W_toggleThumb{animation:.35s cubic-bezier(.34,1.45,.64,1) both KApx_W_toggle-off}@keyframes KApx_W_toggle-on{0%{translate:0}55%{translate:calc(var(--toggle-travel) + var(--toggle-overshoot)) 0}80%,to{translate:var(--toggle-travel) 0}}@keyframes KApx_W_toggle-off{0%{translate:var(--toggle-travel) 0}55%{translate:calc(0px - var(--toggle-overshoot)) 0}80%,to{translate:0}}.KApx_W_toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}.KApx_W_toggle:disabled{opacity:.45;cursor:not-allowed}@media (prefers-reduced-motion:reduce){.KApx_W_card,.KApx_W_header,.KApx_W_mark,.KApx_W_chevron,.KApx_W_chevronOpen,.KApx_W_rangeBubble,.KApx_W_selectChevron,.KApx_W_selectChevronOpen,.KApx_W_selectPopup,.KApx_W_toggleTrack,.KApx_W_toggleThumb{transition:none}.KApx_W_toggle[data-moved] .KApx_W_toggleThumb{animation:none}.KApx_W_disclosure{transition-property:opacity}}", document.head.appendChild(tag);
		}
		var settings_card_module_default = {
			badge: "KApx_W_badge",
			badges: "KApx_W_badges",
			body: "KApx_W_body",
			card: "KApx_W_card",
			cardNested: "KApx_W_cardNested",
			cardOpen: "KApx_W_cardOpen",
			chevron: "KApx_W_chevron",
			chevronOpen: "KApx_W_chevronOpen",
			control: "KApx_W_control",
			description: "KApx_W_description",
			disclosure: "KApx_W_disclosure",
			failed: "KApx_W_failed",
			field: "KApx_W_field",
			head: "KApx_W_head",
			header: "KApx_W_header",
			headerAction: "KApx_W_headerAction",
			headerStatic: "KApx_W_headerStatic",
			headText: "KApx_W_headText",
			hint: "KApx_W_hint",
			input: "KApx_W_input",
			inputInvalid: "KApx_W_inputInvalid",
			invalid: "KApx_W_invalid",
			label: "KApx_W_label",
			mark: "KApx_W_mark",
			name: "KApx_W_name",
			notExposed: "KApx_W_notExposed",
			rangeAnchor: "KApx_W_rangeAnchor",
			rangeBubble: "KApx_W_rangeBubble",
			rangeEnds: "KApx_W_rangeEnds",
			rangeSlider: "KApx_W_rangeSlider",
			readOnly: "KApx_W_readOnly",
			reset: "KApx_W_reset",
			segment: "KApx_W_segment",
			segmentGroup: "KApx_W_segmentGroup",
			select: "KApx_W_select",
			selectButton: "KApx_W_selectButton",
			selectChevron: "KApx_W_selectChevron",
			selectChevronOpen: "KApx_W_selectChevronOpen",
			selectLabel: "KApx_W_selectLabel",
			selectOption: "KApx_W_selectOption",
			selectOptionActive: "KApx_W_selectOptionActive",
			selectOptionSelected: "KApx_W_selectOptionSelected",
			selectPopup: "KApx_W_selectPopup",
			selectPopupClose: "KApx_W_selectPopupClose",
			selectPopupOpen: "KApx_W_selectPopupOpen",
			selectWrap: "KApx_W_selectWrap",
			"settings-card": "KApx_W_settings-card",
			toggle: "KApx_W_toggle",
			"toggle-off": "KApx_W_toggle-off",
			"toggle-on": "KApx_W_toggle-on",
			toggleThumb: "KApx_W_toggleThumb",
			toggleTrack: "KApx_W_toggleTrack"
		};
		// src/client/CardDefaultPresetField.tsx
		/**
		* Render the default-preset select.
		* @param props - the field contract and the roster to list.
		* @returns the field.
		*/
		function CardDefaultPresetField(props) {
			let presets = props.presets, rows = presetChoiceRows(presets ?? []), unlisted = props.text !== "" && presets !== void 0 && !presets.some((preset) => preset.id === props.text);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: settings_card_module_default.field,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: settings_card_module_default.head,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
							className: settings_card_module_default.label,
							htmlFor: props.id,
							children: props.label
						}), props.overridden ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: settings_card_module_default.badges,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: settings_card_module_default.badge,
								children: props.overriddenLabel
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: settings_card_module_default.reset,
								disabled: props.disabled,
								onClick: props.onReset,
								children: props.resetLabel
							})]
						}) : null]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
						id: props.id,
						className: settings_card_module_default.select,
						value: props.text,
						disabled: props.disabled,
						"aria-invalid": props.invalid || void 0,
						onChange: (event) => {
							props.onEdit(event.target.value);
						},
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: "",
								children: inheritPresetLabel(presets ?? [])
							}),
							unlisted ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
								value: props.text,
								children: [props.text, t("exec.mode.removed")]
							}) : null,
							rows.builtin.length > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("optgroup", {
								label: t("exec.mode.builtinGroup"),
								children: rows.builtin.map((row) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
									value: row.id,
									disabled: row.disabled,
									children: row.label
								}, row.id))
							}) : null,
							rows.custom.length > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("optgroup", {
								label: t("exec.mode.customGroup"),
								children: rows.custom.map((row) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
									value: row.id,
									disabled: row.disabled,
									children: row.label
								}, row.id))
							}) : null
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: props.invalid ? settings_card_module_default.invalid : settings_card_module_default.hint,
						title: props.hintTitle,
						children: props.invalid ? props.invalidLabel : props.hint
					})
				]
			});
		}
		/** The nearest ancestor that scrolls vertically, or the viewport's root. */
		function scroller(node) {
			for (let parent = node.parentElement; parent !== null; parent = parent.parentElement) {
				let overflow = getComputedStyle(parent).overflowY;
				if (overflow === "auto" || overflow === "scroll") return parent;
			}
			return node.ownerDocument.documentElement;
		}
		/**
		* Render the control with its coarse-adjustment bubble.
		* @param props - the range, the value and the two report callbacks.
		* @returns the anchor holding the control and the bubble.
		*/
		function RangeBubble(props) {
			let { min, max, step, disabled = !1 } = props, [open, setOpen] = (0, react.useState)(!1), [side, setSide] = (0, react.useState)("above"), [live, setLive] = (0, react.useState)(null), anchorRef = (0, react.useRef)(null), timer = (0, react.useRef)(void 0), hovered = (0, react.useRef)(!1), focused = (0, react.useRef)(!1), dragging = (0, react.useRef)(!1);
			(0, react.useEffect)(() => () => {
				clearTimeout(timer.current);
			}, []), (0, react.useEffect)(() => {
				disabled && (clearTimeout(timer.current), setOpen(!1));
			}, [disabled]);
			let show = () => {
				let anchor = anchorRef.current;
				if (anchor !== null) {
					let room = anchor.getBoundingClientRect().top - scroller(anchor).getBoundingClientRect().top;
					setSide(room >= 64 ? "above" : "below");
				}
				setOpen(!0);
			}, schedule = () => {
				clearTimeout(timer.current), disabled || (hovered.current || focused.current || dragging.current ? open || (timer.current = setTimeout(show, focused.current ? 0 : 220)) : timer.current = setTimeout(() => {
					setOpen(!1);
				}, 200));
			}, commit = (value) => {
				dragging.current = !1, setLive(null), props.onCommit(value), schedule();
			}, onChange = (event) => {
				let value = Number(event.target.value);
				setLive(value), props.onInput(value);
			}, onKeyUp = (event) => {
				live !== null && commit(live), event.key === "Escape" && (clearTimeout(timer.current), setOpen(!1));
			}, shown = live ?? Math.min(max, Math.max(min, props.value));
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				ref: anchorRef,
				className: settings_card_module_default.rangeAnchor,
				onPointerEnter: () => {
					hovered.current = !0, schedule();
				},
				onPointerLeave: () => {
					hovered.current = !1, schedule();
				},
				onFocus: () => {
					focused.current = !0, schedule();
				},
				onBlur: (event) => {
					event.currentTarget.contains(event.relatedTarget) || (focused.current = !1, live === null ? schedule() : commit(live));
				},
				children: [props.children, /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: settings_card_module_default.rangeBubble,
					"data-open": open ? "" : void 0,
					"data-side": side,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						type: "range",
						className: settings_card_module_default.rangeSlider,
						min,
						max,
						step,
						value: shown,
						"aria-label": props.label,
						tabIndex: open ? 0 : -1,
						disabled,
						style: { "--range-fill": `${(shown - min) / (max - min) * 100}%` },
						onPointerDown: () => {
							dragging.current = !0;
						},
						onPointerUp: (event) => {
							commit(Number(event.currentTarget.value));
						},
						onPointerCancel: (event) => {
							commit(Number(event.currentTarget.value));
						},
						onChange,
						onKeyUp
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: settings_card_module_default.rangeEnds,
						"aria-hidden": "true",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: min }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: max })]
					})]
				})]
			});
		}
		// src/client/SegmentGroup.tsx
		/**
		* The family's segmented control: a quiet track whose options share one
		* highlight that slides to the pressed option, instead of each option fading
		* its own background out and the next one in. The settings fields' small
		* choices and the Web Extensions TAB strip both render through it, so the two
		* read as one control.
		*
		* The caller builds the option buttons and marks the pressed one with
		* `data-active`; the group measures that button after every render and writes
		* its box as four custom properties, and the stylesheet draws the highlight
		* there (`.segmentGroup[data-pill]::before`). Attribute and first placement
		* land in the same task, so the highlight appears in place and only later
		* changes slide. A ResizeObserver re-measures when the group or an option
		* changes size: a longer locale, a font arriving, a container growing, a
		* strip wrapping onto a second line.
		*/
		/** The attribute marking a group whose highlight has been placed. */
		let PILL_ATTR = "data-pill", PILL_PROPERTIES = [
			"--segment-pill-x",
			"--segment-pill-y",
			"--segment-pill-w",
			"--segment-pill-h"
		];
		/**
		* Write the highlight's box from the pressed option's box, or take the
		* highlight off when nothing is pressed or the group has no layout yet.
		* The two boxes are read in viewport pixels and turned back into the group's
		* own CSS pixels, so a dialog that opens through a scale transform still
		* lands the highlight on its option.
		*/
		function placePill(group) {
			let item = group.querySelector(":scope > [data-active]"), box = group.getBoundingClientRect();
			if (item === null || group.offsetWidth === 0 || box.width === 0) {
				group.removeAttribute(PILL_ATTR);
				for (let property of PILL_PROPERTIES) group.style.removeProperty(property);
				return;
			}
			let scale = box.width / group.offsetWidth, itemBox = item.getBoundingClientRect();
			[
				(itemBox.left - box.left) / scale - group.clientLeft,
				(itemBox.top - box.top) / scale - group.clientTop,
				itemBox.width / scale,
				itemBox.height / scale
			].forEach((value, index) => {
				group.style.setProperty(PILL_PROPERTIES[index], `${Math.round(value * 100) / 100}px`);
			}), group.hasAttribute(PILL_ATTR) || group.setAttribute(PILL_ATTR, "");
		}
		/**
		* Render a segmented track around the caller's option buttons.
		* @param props - the track's attributes (role, accessible name, key handler) and its options.
		* @returns the track.
		*/
		function SegmentGroup(props) {
			let { children, className, ...rest } = props, group = (0, react.useRef)(null), count = react.Children.count(children);
			return (0, react.useLayoutEffect)(() => {
				group.current !== null && placePill(group.current);
			}), (0, react.useLayoutEffect)(() => {
				let element = group.current;
				if (element === null || typeof ResizeObserver > "u") return;
				let observer = new ResizeObserver(() => {
					placePill(element);
				});
				observer.observe(element);
				for (let item of Array.from(element.children)) observer.observe(item);
				return () => {
					observer.disconnect();
				};
			}, [count]), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				...rest,
				ref: group,
				className: className === void 0 ? settings_card_module_default.segmentGroup : `${settings_card_module_default.segmentGroup} ${className}`,
				children
			});
		}
		// src/client/PluginSettingsCard.tsx
		/**
		* Family-shared chrome for plugin settings cards: a disclosure header naming
		* the plugin and what its settings govern, the controls inside, and the line
		* that reports a refused write. A pick is written the moment it is made and a
		* typed value after a pause, so the card has no save button and nothing waits
		* on the reader. Renders nothing while the namespace is unavailable — a
		* deployment that does not compose the owning plugin should show no trace of
		* it. Inlined into each consumer's client bundle; mirrors the official
		* ui-plugin-config PluginCard in a self-contained slice.
		*
		* Every field inside the body is one settings row: the label and its hint on
		* the left, the control on the right, a hairline between two rows; a narrow
		* card stacks the control under the text (settings-card.module.css).
		*/
		/**
		* What a text field inside a card reaches without its plugin wiring it: write
		* the pending draft now (Enter, leaving the field) or put it back (Escape).
		* Picks need neither; they are written the moment they are made.
		*/
		let CardApply = (0, react.createContext)(null);
		/**
		* Render one plugin settings card.
		* @param props - the plugin's copy keys, its form state, and its controls.
		* @returns the card, or nothing while the namespace is still loading.
		*/
		function PluginSettingsCard(props) {
			let [open, setOpen] = (0, react.useState)(props.defaultOpen ?? !0), { state, alwaysOpen } = props, expanded = alwaysOpen === !0 || open, [bodyPhase, setBodyPhase] = (0, react.useState)(expanded ? "shown" : "hidden"), bodyRef = (0, react.useRef)(null);
			if ((0, react.useLayoutEffect)(() => {
				if (expanded) {
					if (bodyPhase === "hidden") setBodyPhase("collapsed");
					else if (bodyPhase === "collapsed") {
						let node = bodyRef.current;
						node !== null && node.offsetHeight, setBodyPhase("entering");
					} else bodyPhase === "closing" && setBodyPhase("entering");
				} else bodyPhase === "collapsed" ? setBodyPhase("hidden") : (bodyPhase === "entering" || bodyPhase === "shown") && setBodyPhase("closing");
			}, [expanded, bodyPhase]), (0, react.useEffect)(() => {
				if (bodyPhase !== "entering" && bodyPhase !== "closing") return;
				let timer = setTimeout(() => {
					setBodyPhase(bodyPhase === "entering" ? "shown" : "hidden");
				}, 180);
				return () => {
					clearTimeout(timer);
				};
			}, [bodyPhase]), !state.available) return null;
			let title = props.t(props.titleKey), description = props.t(props.descriptionKey), descriptionTitle = props.descriptionTitleKey === void 0 ? description : props.t(props.descriptionTitleKey), baseClass = expanded ? `${settings_card_module_default.cardOpen} ${settings_card_module_default.card}` : settings_card_module_default.card, cardClass = props.density === "nested" ? `${baseClass} ${settings_card_module_default.cardNested}` : baseClass, bodyRegion = (content) => bodyPhase === "hidden" ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: settings_card_module_default.disclosure,
				"data-state": bodyPhase,
				ref: bodyRef,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: settings_card_module_default.body,
					children: content
				})
			}), header = alwaysOpen === !0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: settings_card_module_default.headerStatic,
				children: [
					props.icon === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: settings_card_module_default.mark,
						"aria-hidden": "true",
						children: props.icon
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: settings_card_module_default.headText,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: settings_card_module_default.name,
							id: props.titleId,
							title,
							children: title
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: settings_card_module_default.description,
							title: descriptionTitle,
							children: props.descriptionNode ?? description
						})]
					}),
					props.headerAction === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: settings_card_module_default.headerAction,
						children: props.headerAction
					})
				]
			}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
				type: "button",
				className: settings_card_module_default.header,
				"aria-expanded": open,
				"aria-label": `${props.t(open ? "settings.collapse" : "settings.expand")}: ${title}`,
				onClick: () => {
					setOpen(!open);
				},
				children: [
					props.icon === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: settings_card_module_default.mark,
						"aria-hidden": "true",
						children: props.icon
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: settings_card_module_default.headText,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: settings_card_module_default.name,
							id: props.titleId,
							title,
							children: title
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: settings_card_module_default.description,
							title: descriptionTitle,
							children: props.descriptionNode ?? description
						})]
					}),
					props.headerAction === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: settings_card_module_default.headerAction,
						children: props.headerAction
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
						width: "14",
						height: "14",
						viewBox: "0 0 14 14",
						fill: "none",
						xmlns: "http://www.w3.org/2000/svg",
						className: open ? `${settings_card_module_default.chevron} ${settings_card_module_default.chevronOpen}` : settings_card_module_default.chevron,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
							d: "M11.8486 5.5L11.4238 5.92383L8.69727 8.65137C8.44157 8.90706 8.21562 9.13382 8.01172 9.29785C7.79912 9.46883 7.55595 9.61756 7.25 9.66602C7.08435 9.69222 6.91565 9.69222 6.75 9.66602C6.44405 9.61756 6.20088 9.46883 5.98828 9.29785C5.78438 9.13382 5.55843 8.90706 5.30273 8.65137L2.57617 5.92383L2.15137 5.5L3 4.65137L3.42383 5.07617L6.15137 7.80273C6.42595 8.07732 6.59876 8.24849 6.74023 8.3623C6.87291 8.46904 6.92272 8.47813 6.9375 8.48047C6.97895 8.48703 7.02105 8.48703 7.0625 8.48047C7.07728 8.47813 7.12709 8.46904 7.25977 8.3623C7.40124 8.24849 7.57405 8.07732 7.84863 7.80273L10.5762 5.07617L11 4.65137L11.8486 5.5Z",
							fill: "currentColor"
						})
					})
				]
			}), notExposedNotice = state.exposed || props.hideNotExposedNotice === !0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
				className: settings_card_module_default.notExposed,
				role: "status",
				children: props.t("settings.notExposed")
			});
			if (!state.exposed && props.renderChildrenWhenNotExposed !== !0) return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
				className: cardClass,
				children: [header, bodyRegion(notExposedNotice)]
			});
			let bodyVisible = props.headerOnly !== !0;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
				className: cardClass,
				children: [header, bodyVisible ? bodyRegion(/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
					notExposedNotice,
					state.writable ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: settings_card_module_default.readOnly,
						role: "status",
						children: props.t("settings.readOnly")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardApply.Provider, {
						value: {
							commit: props.onSave,
							revert: props.onDiscard
						},
						children: props.children
					}),
					props.hideFooter !== !0 && state.failed ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: settings_card_module_default.failed,
						role: "status",
						children: [props.t("settings.saveFailed"), state.failedReason ? " - " + state.failedReason : ""]
					}) : null
				] })) : null]
			});
		}
		/**
		* A typed value field. Its draft is written after a pause in typing, at once on
		* Enter or when focus leaves, and Escape puts the stored value back. `numeric`
		* only hints the keypad: which drafts a field accepts is decided by its spec.
		* A field given a `range` also offers the coarse slider bubble: dragging fills
		* the draft live and releasing writes it.
		*/
		function ValueField(props) {
			let apply = (0, react.useContext)(CardApply), settledByKey = (0, react.useRef)(!1), onKeyDown = (event) => {
				apply === null || event.key !== "Enter" && event.key !== "Escape" || (event.preventDefault(), settledByKey.current = !0, event.key === "Enter" ? apply.commit() : apply.revert(), event.currentTarget.blur());
			}, input = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
				id: props.id,
				className: props.invalid ? settings_card_module_default.inputInvalid : settings_card_module_default.input,
				type: "text",
				...props.numeric === !0 ? { inputMode: "numeric" } : {},
				...props.invalid ? { "aria-invalid": !0 } : {},
				value: props.text,
				placeholder: props.placeholder ?? "",
				disabled: props.disabled,
				onChange: (event) => {
					props.onEdit(event.target.value);
				},
				onKeyDown,
				onFocus: () => {
					settledByKey.current = !1;
				},
				onBlur: () => {
					settledByKey.current ? settledByKey.current = !1 : apply?.commit();
				}
			}), { range } = props, typed = Number(props.text);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: settings_card_module_default.field,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: settings_card_module_default.head,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
							className: settings_card_module_default.label,
							htmlFor: props.id,
							children: props.label
						}), props.overridden ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: settings_card_module_default.badges,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: settings_card_module_default.badge,
								children: props.overriddenLabel
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: settings_card_module_default.reset,
								disabled: props.disabled,
								onClick: props.onReset,
								children: props.resetLabel
							})]
						}) : null]
					}),
					range === void 0 ? input : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RangeBubble, {
						min: range.min,
						max: range.max,
						step: range.step,
						value: props.text.trim() === "" || Number.isNaN(typed) ? range.min : typed,
						label: `${props.label} ${range.min}–${range.max}`,
						disabled: props.disabled,
						onInput: (value) => {
							props.onEdit(String(value));
						},
						onCommit: (value) => {
							props.onEdit(String(value)), apply?.commit();
						},
						children: input
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: props.invalid ? settings_card_module_default.invalid : settings_card_module_default.hint,
						title: props.hintTitle,
						children: props.invalid ? props.invalidLabel : props.hint
					})
				]
			});
		}
		let NON_SKIN_BODY_MARKERS = /* @__PURE__ */ new Set(["dshSkinCenter", "dshSidebarCollapsed"]);
		function isSkinActive() {
			return Object.keys(document.body.dataset).some((key) => key.startsWith("dsh") && !NON_SKIN_BODY_MARKERS.has(key));
		}
		/**
		* The shared dual-mode select control. While an appearance skin is active it
		* renders the legacy native `<select>` untouched, so element-level skin
		* selectors keep working; under the default appearance it renders a
		* self-drawn `role="listbox"` popup whose open/close is transition-animated.
		* Cards reach it through BooleanField/ChoiceField; editors outside a card
		* (the side-card prefs) bind it directly through onEdit.
		* 双模式下拉框：皮肤激活时用原生 select，默认外观用自绘动画弹层。
		*/
		function SelectField(props) {
			let { id, options, value } = props, [open, setOpen] = (0, react.useState)(!1), [closing, setClosing] = (0, react.useState)(!1), [phase, setPhase] = (0, react.useState)("initial"), [activeIndex, setActiveIndex] = (0, react.useState)(0), closeTimer = (0, react.useRef)(void 0), wrapRef = (0, react.useRef)(null), popupRef = (0, react.useRef)(null), currentIndex = () => {
				let index = options.findIndex((option) => option.value === value);
				return index >= 0 ? index : 0;
			}, close = (0, react.useCallback)(() => {
				closeTimer.current !== void 0 && clearTimeout(closeTimer.current), setClosing(!0), closeTimer.current = setTimeout(() => {
					setClosing(!1), setOpen(!1);
				}, 100);
			}, []), openPopup = () => {
				closeTimer.current !== void 0 && clearTimeout(closeTimer.current), setActiveIndex(currentIndex()), setPhase("initial"), setClosing(!1), setOpen(!0);
			}, commit = (index) => {
				let option = options[index];
				option && props.onEdit(option.value), close();
			}, onTriggerClick = () => {
				props.disabled || (open && !closing ? close() : openPopup());
			}, onKeyDown = (event) => {
				if (props.disabled) return;
				let count = options.length;
				switch (event.key) {
					case "ArrowDown":
					case "ArrowUp":
					case "Enter":
					case " ":
						event.preventDefault(), open ? closing || (event.key === "ArrowDown" ? setActiveIndex((index) => (index + 1) % count) : event.key === "ArrowUp" ? setActiveIndex((index) => (index - 1 + count) % count) : commit(activeIndex)) : openPopup();
						break;
					case "Escape":
						open && (event.preventDefault(), event.stopPropagation(), close());
						break;
					case "Tab": open && close();
				}
			};
			if ((0, react.useEffect)(() => () => {
				closeTimer.current !== void 0 && clearTimeout(closeTimer.current);
			}, []), (0, react.useLayoutEffect)(() => {
				open && !closing && phase === "initial" && (popupRef.current?.offsetHeight, setPhase("open"));
			}, [
				open,
				closing,
				phase
			]), (0, react.useEffect)(() => {
				if (!open) return;
				let onPointerDown = (event) => {
					let target = event.target;
					target instanceof Node && !wrapRef.current?.contains(target) && close();
				};
				return document.addEventListener("pointerdown", onPointerDown), () => document.removeEventListener("pointerdown", onPointerDown);
			}, [open, close]), (0, react.useEffect)(() => {
				props.disabled && open && close();
			}, [
				props.disabled,
				open,
				close
			]), isSkinActive()) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
				id,
				className: settings_card_module_default.select,
				value,
				disabled: props.disabled,
				onChange: (event) => {
					props.onEdit(event.target.value);
				},
				children: options.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
					value: option.value,
					children: option.label
				}, option.value))
			});
			let label = options.find((option) => option.value === value)?.label ?? "", popupClass = closing ? `${settings_card_module_default.selectPopup} ${settings_card_module_default.selectPopupClose}` : phase === "open" ? `${settings_card_module_default.selectPopup} ${settings_card_module_default.selectPopupOpen}` : settings_card_module_default.selectPopup;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: settings_card_module_default.selectWrap,
				ref: wrapRef,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					id,
					className: `${settings_card_module_default.select} ${settings_card_module_default.selectButton}`,
					disabled: props.disabled,
					"aria-haspopup": "listbox",
					"aria-expanded": open,
					"aria-activedescendant": open ? `${id}-o${activeIndex}` : void 0,
					"aria-invalid": props.invalid || void 0,
					onClick: onTriggerClick,
					onKeyDown,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: settings_card_module_default.selectLabel,
						children: label
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
						width: "14",
						height: "14",
						viewBox: "0 0 14 14",
						fill: "none",
						xmlns: "http://www.w3.org/2000/svg",
						className: open ? `${settings_card_module_default.selectChevron} ${settings_card_module_default.selectChevronOpen}` : settings_card_module_default.selectChevron,
						"aria-hidden": "true",
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
							d: "M11.8486 5.5L11.4238 5.92383L8.69727 8.65137C8.44157 8.90706 8.21562 9.13382 8.01172 9.29785C7.79912 9.46883 7.55595 9.61756 7.25 9.66602C7.08435 9.69222 6.91565 9.69222 6.75 9.66602C6.44405 9.61756 6.20088 9.46883 5.98828 9.29785C5.78438 9.13382 5.55843 8.90706 5.30273 8.65137L2.57617 5.92383L2.15137 5.5L3 4.65137L3.42383 5.07617L6.15137 7.80273C6.42595 8.07732 6.59876 8.24849 6.74023 8.3623C6.87291 8.46904 6.92272 8.47813 6.9375 8.48047C6.97895 8.48703 7.02105 8.48703 7.0625 8.48047C7.07728 8.47813 7.12709 8.46904 7.25977 8.3623C7.40124 8.24849 7.57405 8.07732 7.84863 7.80273L10.5762 5.07617L11 4.65137L11.8486 5.5Z",
							fill: "currentColor"
						})
					})]
				}), open ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: popupClass,
					role: "listbox",
					ref: popupRef,
					children: options.map((option, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						id: `${id}-o${index}`,
						role: "option",
						"aria-selected": option.value === value,
						className: `${settings_card_module_default.selectOption}${option.value === value ? ` ${settings_card_module_default.selectOptionSelected}` : ""}${index === activeIndex && !closing ? ` ${settings_card_module_default.selectOptionActive}` : ""}`,
						onClick: () => {
							commit(index);
						},
						children: option.label
					}, option.value))
				}) : null]
			});
		}
		/**
		* A visible segmented group for a small set of mutually exclusive values.
		* Every option stays on screen, so inherit/on/off and short enum fields take
		* one click without opening a popup. The pressed option carries the group's
		* sliding highlight and `aria-pressed`; the group takes the field label as its
		* accessible name.
		*/
		function SegmentField(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SegmentGroup, {
				id: props.id,
				role: "group",
				"aria-label": props.label,
				"aria-invalid": props.invalid || void 0,
				children: props.options.map((option, index) => {
					let active = option.value === props.value;
					return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: settings_card_module_default.segment,
						"aria-pressed": active,
						disabled: props.disabled,
						"data-active": active ? "" : void 0,
						"data-segment-index": index,
						onClick: () => {
							active || props.onEdit(option.value);
						},
						children: option.label
					}, option.value);
				})
			});
		}
		/** A boolean field: 继承 / 开 / 关. */
		function BooleanField(props) {
			let segmented = props.presentation !== "select";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: settings_card_module_default.field,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: settings_card_module_default.head,
						children: [segmented ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: settings_card_module_default.label,
							children: props.label
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
							className: settings_card_module_default.label,
							htmlFor: props.id,
							children: props.label
						}), props.overridden ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: settings_card_module_default.badges,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: settings_card_module_default.badge,
								children: props.overriddenLabel
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: settings_card_module_default.reset,
								disabled: props.disabled,
								onClick: props.onReset,
								children: props.resetLabel
							})]
						}) : null]
					}),
					segmented ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SegmentField, {
						id: props.id,
						label: props.label,
						options: [
							{
								value: "",
								label: props.inheritLabel
							},
							{
								value: "true",
								label: props.onLabel
							},
							{
								value: "false",
								label: props.offLabel
							}
						],
						value: props.text,
						disabled: props.disabled,
						invalid: props.invalid,
						onEdit: props.onEdit
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SelectField, {
						id: props.id,
						options: [
							{
								value: "",
								label: props.inheritLabel
							},
							{
								value: "true",
								label: props.onLabel
							},
							{
								value: "false",
								label: props.offLabel
							}
						],
						value: props.text,
						disabled: props.disabled,
						invalid: props.invalid,
						onEdit: props.onEdit
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: settings_card_module_default.hint,
						title: props.hintTitle,
						children: props.hint
					})
				]
			});
		}
		/** An enumerated field, selecting or segmenting its small choice set. */
		function ChoiceField(props) {
			let segmented = props.presentation === "segment", options = [{
				value: "",
				label: props.inheritLabel
			}, ...props.choices];
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: settings_card_module_default.field,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: settings_card_module_default.head,
						children: [segmented ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: settings_card_module_default.label,
							children: props.label
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
							className: settings_card_module_default.label,
							htmlFor: props.id,
							children: props.label
						}), props.overridden ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: settings_card_module_default.badges,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: settings_card_module_default.badge,
								children: props.overriddenLabel
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: settings_card_module_default.reset,
								disabled: props.disabled,
								onClick: props.onReset,
								children: props.resetLabel
							})]
						}) : null]
					}),
					segmented ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SegmentField, {
						id: props.id,
						label: props.label,
						options,
						value: props.text,
						disabled: props.disabled,
						invalid: props.invalid,
						onEdit: props.onEdit
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SelectField, {
						id: props.id,
						options,
						value: props.text,
						disabled: props.disabled,
						invalid: props.invalid,
						onEdit: props.onEdit
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: props.invalid ? settings_card_module_default.invalid : settings_card_module_default.hint,
						title: props.hintTitle,
						children: props.invalid ? props.invalidLabel : props.hint
					})
				]
			});
		}
		/**
		* A free-text field. An empty draft clears the field. `entry` is `pick` when
		* the text arrives whole from a picker (a preset or a reasoning level).
		*/
		function textField(field, entry = "type") {
			return {
				field,
				entry,
				format: (value) => typeof value == "string" ? value : "",
				parse: (text) => {
					let trimmed = text.trim();
					return trimmed === "" ? { kind: "clear" } : {
						kind: "set",
						value: trimmed
					};
				}
			};
		}
		/** A boolean field, edited through true/false draft text. */
		function booleanField(field) {
			return {
				field,
				entry: "pick",
				format: (value) => typeof value == "boolean" ? String(value) : "",
				parse: (text) => {
					let trimmed = text.trim();
					if (trimmed === "") return { kind: "clear" };
					if (trimmed === "true") return {
						kind: "set",
						value: !0
					};
					if (trimmed === "false") return {
						kind: "set",
						value: !1
					};
				}
			};
		}
		/** An enumerated string field; only the listed choices are accepted. An empty draft clears the field. */
		function choiceField(field, choices) {
			return {
				field,
				entry: "pick",
				format: (value) => typeof value == "string" && choices.includes(value) ? value : "",
				parse: (text) => text === "" ? { kind: "clear" } : choices.includes(text) ? {
					kind: "set",
					value: text
				} : void 0
			};
		}
		/**
		* Applies one card's edits to one settings namespace as the reader makes them.
		*
		* The Host is the only authority on whether a value was accepted — its
		* validators own the constraints no schema can express — so the outcome is
		* read back from the section rather than predicted here. A write that did not
		* land puts each pick back to the stored value, the way a switch that could not
		* flip springs back, and keeps typed text so the reader can correct it instead
		* of retyping.
		*/
		var CardForm = class {
			scope;
			specs;
			staged = /* @__PURE__ */ new Map();
			listeners = /* @__PURE__ */ new Set();
			/** The form subscription installed in the constructor; released by dispose(). */
			disposeForm;
			disposed = !1;
			/** The pending write of typed text, waiting for typing to pause. */
			typePause;
			saving = !1;
			/** A save asked for while one was in flight; it runs once the first settles (#1754). */
			saveQueued = !1;
			failed = !1;
			failedReason;
			/** @param scope - the bound configuration form for this card's namespace. */
			constructor(scope, specs) {
				this.scope = scope, this.specs = new Map(specs.map((spec) => [spec.field, spec])), this.disposeForm = scope.subscribe(() => {
					this.publish();
				});
			}
			/**
			* Release the form subscription and every bound store listener. The card
			* must call this on teardown; later calls are no-ops.
			*/
			dispose() {
				this.disposed || (this.disposed = !0, clearTimeout(this.typePause), this.disposeForm(), this.listeners.clear());
			}
			/** Publish a projection of this form, rebuilt whenever the form or a draft changes. */
			bind(project) {
				let store = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)(project());
				return this.listeners.add(() => {
					store.set(project());
				}), store;
			}
			/** Read the card-level state: what the Host serves, and what is still waiting to be written. */
			shell() {
				let snapshot = this.scope.getSnapshot(), plan = this.plan();
				return {
					available: snapshot.status !== "loading",
					exposed: snapshot.status === "ready",
					writable: snapshot.writable,
					dirty: plan.length > 0,
					invalid: plan.some((item) => item.judge === void 0),
					saving: this.saving,
					failed: this.failed,
					...this.failedReason === void 0 ? {} : { failedReason: this.failedReason }
				};
			}
			/** Read one field's state from the effective section and its staged draft. */
			field(field) {
				let spec = this.specOf(field), staged = this.staged.get(field);
				if (staged === void 0) return {
					text: spec.format(this.sectionValue(field)),
					overridden: this.stored(field),
					invalid: !1
				};
				let write = staged.clear ? { kind: "clear" } : spec.parse(staged.text);
				return {
					text: staged.text,
					overridden: write?.kind === "set",
					invalid: write === void 0
				};
			}
			/** The actions the card's slot registration injects. */
			actions() {
				return {
					edit: (field, text) => {
						this.stage(field, {
							text,
							clear: !1
						});
					},
					resetField: (field) => {
						this.stage(field, {
							text: this.specOf(field).format(this.baseValue(field)),
							clear: !0
						});
					},
					save: () => {
						this.applyNow();
					},
					discard: () => {
						clearTimeout(this.typePause), (this.staged.size !== 0 || this.failed) && (this.staged.clear(), this.failed = !1, this.failedReason = void 0, this.publish());
					}
				};
			}
			/**
			* Run one write, and re-run it once if another was asked for while this one
			* was still in flight.
			*
			* A write is a Host round trip that also drives the profile reconcile, and
			* the Host runs it inside one exclusive transaction. Answering an edit that
			* arrives mid-flight by returning immediately dropped it with no explanation
			* (#1754). Serializing instead means an edit made while another write is
			* still settling is written against the settled state.
			* @returns settlement after the mutation and the read-back.
			*/
			async requestSave() {
				this.saving ? this.saveQueued = !0 : (await this.save(), this.saveQueued && (this.saveQueued = !1, await this.requestSave()));
			}
			/**
			* Write every valid draft in one atomic form mutation, then re-seed from
			* what the Host accepted. A draft the field does not accept stays on screen,
			* unwritten, without holding the others back.
			*
			* The batch rides one mutate, so cross-field validate hooks (baseURL+model)
			* judge it as a unit: the Host either applies every write or refuses the
			* batch. The form contract answers a refusal or a skipped write with `false`
			* (it recovers with a fresh Host view instead of throwing), so the outcome is
			* judged twice: the answer itself, and then the settled snapshot read back
			* one planned write at a time. One missed write fails the whole batch. A
			* transport that rejects instead (the dsh-web bridge controller on a dead
			* connection) reports through the same failure path with its rejection
			* message. A batch that did not land puts its picks and clears back to the
			* stored value and keeps its typed text, so the reader can correct it.
			* @returns settlement after the mutation and the read-back.
			*/
			async save() {
				let valid = this.plan().filter((item) => item.judge !== void 0);
				if (valid.length === 0 || this.saving) return;
				let pending = /* @__PURE__ */ new Map();
				for (let item of valid) pending.set(item.field, this.staged.get(item.field));
				this.saving = !0, this.failed = !1, this.failedReason = void 0, this.publish();
				let ops = valid.map((item) => item.op.op === "set" ? {
					op: "set",
					path: [item.field],
					value: item.op.value
				} : {
					op: "unset",
					path: [item.field]
				}), failedReason, accepted = !1;
				try {
					accepted = await this.scope.mutate(ops);
				} catch (error) {
					failedReason = error instanceof Error ? error.message : String(error);
				}
				let landed = accepted && failedReason === void 0 && valid.every((item) => item.judge());
				for (let [field, before] of pending) this.staged.get(field) === before && (landed || before === void 0 || before.clear || this.specOf(field).entry === "pick") && this.staged.delete(field);
				this.saving = !1, this.failed = !landed, this.failedReason = failedReason, this.publish();
			}
			/**
			* Every staged edit a write would carry. An entry whose draft is not a value
			* its field accepts carries no write: the form is still dirty, and the draft
			* stays on screen rather than being dropped. A staged edit that matches the
			* effective section is not a write at all.
			* @returns the planned writes, in the order the fields were staged.
			*/
			plan() {
				let plan = [];
				for (let [field, staged] of this.staged) {
					let spec = this.specOf(field);
					if (staged.clear) {
						this.stored(field) && plan.push({
							field,
							op: {
								field,
								op: "unset"
							},
							judge: () => this.landedUnset(field)
						});
						continue;
					}
					if (staged.text === spec.format(this.sectionValue(field))) continue;
					let write = spec.parse(staged.text);
					write === void 0 ? plan.push({
						field,
						op: {
							field,
							op: "unset"
						},
						judge: void 0
					}) : write.kind === "clear" ? plan.push({
						field,
						op: {
							field,
							op: "unset"
						},
						judge: () => this.landedUnset(field)
					}) : plan.push({
						field,
						op: {
							field,
							op: "set",
							value: write.value
						},
						judge: () => this.landedSet(field, write.value)
					});
				}
				return plan;
			}
			/**
			* Read-back judgment for a planned set: the user layer must hold the
			* intended value once the mutation has settled.
			*/
			landedSet(field, value) {
				return this.specOf(field).secret ? !0 : this.userLayer()?.[field] === value;
			}
			/**
			* Read-back judgment for a planned unset: the field must be gone from the
			* user layer once the mutation has settled.
			*/
			landedUnset(field) {
				return !this.stored(field);
			}
			/**
			* Take one edit and schedule its write: a pick or a clear is written now,
			* typed text once typing has rested for TYPE_PAUSE_MS.
			*/
			stage(field, edit) {
				this.staged.set(field, edit), this.failed = !1, this.failedReason = void 0, this.publish(), edit.clear || this.specOf(field).entry === "pick" ? this.applyNow() : (clearTimeout(this.typePause), this.typePause = setTimeout(() => {
					this.applyNow();
				}, 600));
			}
			/** Write every pending draft now, taking the place of a waiting pause. */
			applyNow() {
				clearTimeout(this.typePause), this.typePause = void 0, this.disposed || this.requestSave();
			}
			specOf(field) {
				let spec = this.specs.get(field);
				if (spec === void 0) throw Error(`settings card has no field ${field}`);
				return spec;
			}
			snapshotOf() {
				return this.scope.getSnapshot();
			}
			sectionValue(field) {
				return this.snapshotOf().value?.[field];
			}
			baseValue(field) {
				return this.snapshotOf().base?.[field];
			}
			userLayer() {
				return this.snapshotOf().user;
			}
			stored(field) {
				let user = this.userLayer();
				return user !== void 0 && Object.hasOwn(user, field);
			}
			publish() {
				for (let listener of this.listeners) listener();
			}
		};
		// src/client/board-settings.module.css
		let tagId = "task-board:src/client/board-settings.module.css";
		if (typeof document < "u" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null) {
			let tag = document.createElement("style");
			tag.setAttribute("data-plugin-css", tagId), tag.textContent = ".m82KbW_note{color:var(--dsw-alias-label-secondary);margin:4px 0;font-size:12px}.m82KbW_error{color:var(--dsw-alias-state-error-primary);margin:4px 0;font-size:12px}.m82KbW_resolvedList{color:var(--dsw-alias-label-secondary);margin:4px 0 8px;padding-left:16px;font-size:12px}.m82KbW_nestedCards,.m82KbW_power{--task-board-settings-gap:8px}.m82KbW_power{gap:var(--task-board-settings-gap);margin-top:calc(var(--task-board-settings-gap) * 2);flex-direction:column;display:flex}.m82KbW_powerFacts{column-gap:calc(var(--task-board-settings-gap) * 2);color:var(--dsw-alias-label-secondary);grid-template-columns:max-content 1fr;row-gap:2px;margin:0;font-size:12px;line-height:1.5;display:grid}.m82KbW_powerTerm,.m82KbW_powerValue{margin:0}.m82KbW_powerTerm{color:var(--dsw-alias-label-tertiary)}.m82KbW_powerLine{color:var(--dsw-alias-label-secondary);margin:0;font-size:12px;line-height:1.5}.m82KbW_powerError{color:var(--dsw-alias-state-error-primary);margin:0;font-size:12px;line-height:1.5}.m82KbW_nestedCards{gap:var(--task-board-settings-gap);flex-direction:column;margin:0;padding:0;list-style:none;display:flex}", document.head.appendChild(tag);
		}
		var board_settings_module_default = {
			error: "m82KbW_error",
			nestedCards: "m82KbW_nestedCards",
			note: "m82KbW_note",
			power: "m82KbW_power",
			powerError: "m82KbW_powerError",
			powerFacts: "m82KbW_powerFacts",
			powerLine: "m82KbW_powerLine",
			powerTerm: "m82KbW_powerTerm",
			powerValue: "m82KbW_powerValue",
			resolvedList: "m82KbW_resolvedList"
		};
		// src/client/TaskBoardSettingsCard.tsx
		/** The depth choices the card offers, derived from the supported range. */
		let SUBTASK_DEPTH_CHOICES = Array.from({ length: 3 }, (_, index) => String(1 + index));
		/**
		* The roster-poll cadence field: a whole number of seconds inside the
		* supported range, because the Host schema (`sessionPollSeconds`) is numeric.
		* A draft outside the range blocks the save instead of staging a value the
		* Host would clamp behind the user's back.
		*/
		function sessionPollField() {
			return {
				field: "sessionPollSeconds",
				entry: "type",
				format: (value) => typeof value == "number" && Number.isInteger(value) ? String(value) : "",
				parse: (text) => {
					let trimmed = text.trim();
					if (trimmed === "") return { kind: "clear" };
					if (!/^\d+$/.test(trimmed)) return;
					let seconds = Number(trimmed);
					return seconds >= 1 && seconds <= 300 ? {
						kind: "set",
						value: seconds
					} : void 0;
				}
			};
		}
		/**
		* The depth field: a choice among the supported levels whose draft text is a
		* number, because the Host schema (`maxSubtaskDepth`) is numeric. A draft
		* outside the range blocks the save instead of staging a value the Host
		* refuses.
		*/
		function subtaskDepthField() {
			return {
				field: "maxSubtaskDepth",
				entry: "pick",
				format: (value) => typeof value == "number" && Number.isInteger(value) ? String(value) : "",
				parse: (text) => {
					let trimmed = text.trim();
					return trimmed === "" ? { kind: "clear" } : SUBTASK_DEPTH_CHOICES.includes(trimmed) ? {
						kind: "set",
						value: Number(trimmed)
					} : void 0;
				}
			};
		}
		/**
		* The run-launch width field: a whole number of concurrent launches inside the
		* supported range, because the Host schema (`runLaunchWidth`) is numeric. A
		* draft outside the range blocks the save instead of staging a value the Host
		* would clamp behind the user's back.
		*/
		function runLaunchWidthField() {
			return {
				field: "runLaunchWidth",
				entry: "type",
				format: (value) => typeof value == "number" && Number.isInteger(value) ? String(value) : "",
				parse: (text) => {
					let trimmed = text.trim();
					if (trimmed === "") return { kind: "clear" };
					if (!/^\d+$/.test(trimmed)) return;
					let width = Number(trimmed);
					return width >= 1 && width <= 16 ? {
						kind: "set",
						value: width
					} : void 0;
				}
			};
		}
		/**
		* The daily token cap field: whole tokens, 0 for "no gate". Every non-negative
		* whole number is a legal cap, so the draft only has to be one; a blank draft
		* clears the entry back to the schema default (0).
		*/
		function spendBudgetField() {
			return {
				field: "spendBudgetTokens",
				entry: "type",
				format: (value) => typeof value == "number" && Number.isInteger(value) ? String(value) : "",
				parse: (text) => {
					let trimmed = text.trim();
					if (trimmed === "") return { kind: "clear" };
					if (/^\d+$/.test(trimmed)) return {
						kind: "set",
						value: Number(trimmed)
					};
				}
			};
		}
		/**
		* The judge-model field: blank inherits the host model catalog default, and a
		* non-blank draft must be a qualified provider/model route. An unparseable
		* draft blocks the save instead of storing a route nothing can resolve.
		* The new-card default model uses the same gate, so both fields accept exactly
		* the routes an execution can pin.
		*/
		function modelRouteField(field) {
			return {
				field,
				entry: "pick",
				format: (value) => typeof value == "string" ? value : "",
				parse: (text) => {
					let trimmed = text.trim();
					return trimmed === "" ? { kind: "clear" } : parseModelRoute(trimmed) === void 0 ? void 0 : {
						kind: "set",
						value: trimmed
					};
				}
			};
		}
		/** Bridges the `task-board` settings form onto the card's staged form. */
		var TaskBoardSettingsCardController = class {
			dispatch;
			form;
			store;
			/** The deployment's agent-preset roster, once its runtime read has answered. */
			presets;
			/** @param scope - the bound configuration form for the `task-board` namespace. */
			constructor(scope, dispatch) {
				this.dispatch = dispatch, this.form = new CardForm(scope, [
					booleanField("enabled"),
					booleanField("announceToAgent"),
					booleanField("preventIdleSleep"),
					booleanField("trustForwardedProxy"),
					subtaskDepthField(),
					sessionPollField(),
					runLaunchWidthField(),
					spendBudgetField(),
					booleanField("goalRunEnabled"),
					booleanField("goalVerification"),
					modelRouteField("goalVerificationModel"),
					textField("goalVerificationReasoningEffort", "pick"),
					textField("cardDefaultMode", "pick"),
					choiceField("cardDefaultPermission", TASK_PERMISSIONS),
					modelRouteField("cardDefaultModel"),
					textField("cardDefaultReasoningEffort", "pick")
				]), this.store = this.form.bind(() => this.projection());
			}
			projection() {
				return {
					...this.form.shell(),
					enabled: this.form.field("enabled"),
					announceToAgent: this.form.field("announceToAgent"),
					preventIdleSleep: this.form.field("preventIdleSleep"),
					trustForwardedProxy: this.form.field("trustForwardedProxy"),
					maxSubtaskDepth: this.form.field("maxSubtaskDepth"),
					sessionPollSeconds: this.form.field("sessionPollSeconds"),
					runLaunchWidth: this.form.field("runLaunchWidth"),
					spendBudgetTokens: this.form.field("spendBudgetTokens"),
					goalRunEnabled: this.form.field("goalRunEnabled"),
					goalVerification: this.form.field("goalVerification"),
					goalVerificationModel: this.form.field("goalVerificationModel"),
					goalVerificationReasoningEffort: this.form.field("goalVerificationReasoningEffort"),
					cardDefaultMode: this.form.field("cardDefaultMode"),
					cardDefaultPermission: this.form.field("cardDefaultPermission"),
					cardDefaultModel: this.form.field("cardDefaultModel"),
					cardDefaultReasoningEffort: this.form.field("cardDefaultReasoningEffort"),
					...this.presets === void 0 ? {} : { presets: this.presets }
				};
			}
			/**
			* Publish the deployment's agent-preset roster to the default-preset field.
			* The roster is a runtime fact read outside this card (src/client/index.ts
			* wires it once for both the board's pickers and this topic); it can arrive
			* late or not at all, and until it does the field lists the inherit choice
			* alone. This never blocks a save: a deployment that serves no roster still
			* has a writable settings document.
			* @param presets - the roster rows.
			*/
			setPresetRoster(presets) {
				this.presets = presets, this.store.set(this.projection());
			}
			/**
			* Build the face the card's slot registration injects.
			* @returns the card's snapshot and its form actions.
			*/
			inject() {
				return {
					hooks: { taskBoardSettingsCard: this.store },
					...this.form.actions(),
					dispatch: this.dispatch
				};
			}
			/**
			* Release the card's form subscription and bound stores; the slot
			* disposer calls this on teardown.
			*/
			dispose() {
				this.form.dispose();
			}
		};
		/** Kanban mark for the card header: three columns of unequal depth. */
		function BoardMark() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				width: "18",
				height: "18",
				viewBox: "0 0 18 18",
				fill: "none",
				"aria-hidden": "true",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
						x: "2.2",
						y: "2.6",
						width: "3.9",
						height: "12.8",
						rx: "1.95",
						fill: "currentColor"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
						x: "7.05",
						y: "2.6",
						width: "3.9",
						height: "7.6",
						rx: "1.95",
						fill: "currentColor"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
						x: "11.9",
						y: "2.6",
						width: "3.9",
						height: "10.2",
						rx: "1.95",
						fill: "currentColor"
					})
				]
			});
		}
		/**
		* Render the task-board card.
		* @param props - locale copy, the card snapshot, and its form actions.
		* @returns the card.
		*/
		function TaskBoardSettingsCard(props) {
			let { t, renderSlot, dispatch } = props, state = props.useTaskBoardSettingsCard((snapshot) => snapshot), disabled = !state.writable, [power, setPower] = (0, react.useState)(), [verification, setVerification] = (0, react.useState)();
			(0, react.useEffect)(() => {
				let live = !0;
				fetch("api/task-board/verification").then((r) => r.ok ? r.json() : void 0).then((data) => {
					data?.catalog && live && setVerification(data);
				}).catch(() => {});
				let events = new EventSource("api/task-board/events");
				return events.onmessage = (message) => {
					try {
						let frame = JSON.parse(message.data);
						frame.power !== void 0 && live && setPower(frame.power);
					} catch {}
				}, () => {
					live = !1, events.close();
				};
			}, []);
			let catalog = verification?.catalog ?? { groups: [] }, stagedSettings = {
				enabled: state.goalVerification.text !== "false",
				model: state.goalVerificationModel.text,
				reasoningEffort: state.goalVerificationReasoningEffort.text
			}, preview = resolveContract(stagedSettings, catalog), inheritRoute = catalog.default, modelChoices = [{
				value: "",
				label: inheritRoute === void 0 ? t("settings.goalVerificationModelInheritUnknown") : t("settings.goalVerificationModelInherit", { model: inheritRoute.provider + "/" + inheritRoute.model })
			}, ...catalog.groups.flatMap((group) => group.models.map((model) => ({
				value: group.id + "/" + model.id,
				label: modelDisplayLabel({
					id: group.id + "/" + model.id,
					name: model.name ?? model.id,
					provider: group.id
				})
			})))], stagedRoute = parseModelRoute(stagedSettings.model) ?? (inheritRoute === void 0 ? void 0 : {
				provider: inheritRoute.provider,
				model: inheritRoute.model
			}), stagedEfforts = stagedRoute === void 0 ? [] : catalog.groups.find((group) => group.id === stagedRoute.provider)?.models.find((model) => model.id === stagedRoute.model)?.reasoning?.efforts ?? [], effortChoices = [{
				value: "",
				label: stagedRoute === void 0 || stagedEfforts.length === 0 ? t("settings.goalVerificationEffortInheritUnknown") : t("settings.goalVerificationEffortInherit", { effort: catalog.groups.find((group) => group.id === stagedRoute.provider)?.models.find((model) => model.id === stagedRoute.model)?.reasoning?.defaultEffort ?? t("settings.goalVerificationEffortInheritUnknown") })
			}, ...stagedEfforts.map((effort) => ({
				value: effort.id,
				label: effort.name ?? effort.id
			}))], fieldProps = {
				overriddenLabel: t("settings.overridden"),
				resetLabel: t("settings.reset"),
				invalidLabel: t("settings.invalidNumber"),
				disabled
			}, defaultModels = modelOptionsFromCatalog(catalog), defaultModel = state.cardDefaultModel.text, defaultEffortChoices = reasoningEffortsFor(defaultModels, defaultModel).map((effort) => ({
				value: effort,
				label: effort
			})), dropUnhonouredEffort = (nextModel) => {
				let current = state.cardDefaultReasoningEffort.text, kept = reconcileReasoningEffort(defaultModels, nextModel, current);
				kept !== current && props.edit("cardDefaultReasoningEffort", kept);
			}, nestedShell = {
				available: !0,
				exposed: !0,
				writable: state.writable,
				dirty: !1,
				invalid: state.invalid,
				saving: state.saving,
				failed: !1
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(PluginSettingsCard, {
				t,
				titleKey: "settings.title",
				descriptionKey: "settings.description",
				icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(BoardMark, {}),
				defaultOpen: !1,
				state,
				renderChildrenWhenNotExposed: !0,
				hideNotExposedNotice: !0,
				onSave: props.save,
				onDiscard: props.discard,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("ul", {
					className: board_settings_module_default.nestedCards,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(PluginSettingsCard, {
							t,
							density: "nested",
							titleKey: "settings.enabledTopic",
							descriptionKey: "settings.enabledCardHint",
							defaultOpen: !1,
							hideFooter: !0,
							state: nestedShell,
							onSave: props.save,
							onDiscard: props.discard,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(BooleanField, {
									id: "settings-task-board-enabled",
									label: t("settings.enabled"),
									hint: t("settings.enabledHintBrief"),
									hintTitle: t("settings.enabledHint"),
									inheritLabel: t("settings.inherit"),
									onLabel: t("settings.on"),
									offLabel: t("settings.off"),
									...fieldProps,
									...state.enabled,
									onEdit: (text) => {
										props.edit("enabled", text);
									},
									onReset: () => {
										props.resetField("enabled");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(BooleanField, {
									id: "settings-task-board-announce",
									label: t("settings.announceToAgent"),
									hint: t("settings.announceToAgentHintBrief"),
									hintTitle: t("settings.announceToAgentHint"),
									inheritLabel: t("settings.inherit"),
									onLabel: t("settings.on"),
									offLabel: t("settings.off"),
									...fieldProps,
									...state.announceToAgent,
									onEdit: (text) => {
										props.edit("announceToAgent", text);
									},
									onReset: () => {
										props.resetField("announceToAgent");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(BooleanField, {
									id: "settings-task-board-prevent-idle-sleep",
									label: t("settings.preventIdleSleep"),
									hint: t("settings.preventIdleSleepHintBrief"),
									hintTitle: t("settings.preventIdleSleepHint"),
									inheritLabel: t("settings.inherit"),
									onLabel: t("settings.on"),
									offLabel: t("settings.off"),
									...fieldProps,
									...state.preventIdleSleep,
									onEdit: (text) => {
										props.edit("preventIdleSleep", text);
									},
									onReset: () => {
										props.resetField("preventIdleSleep");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(BooleanField, {
									id: "settings-task-board-trust-forwarded-proxy",
									label: t("settings.trustForwardedProxy"),
									hint: t("settings.trustForwardedProxyHintBrief"),
									hintTitle: t("settings.trustForwardedProxyHint"),
									inheritLabel: t("settings.inherit"),
									onLabel: t("settings.on"),
									offLabel: t("settings.off"),
									...fieldProps,
									...state.trustForwardedProxy,
									onEdit: (text) => {
										props.edit("trustForwardedProxy", text);
									},
									onReset: () => {
										props.resetField("trustForwardedProxy");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ValueField, {
									id: "settings-task-board-session-poll",
									label: t("settings.sessionPollSeconds"),
									hint: t("settings.sessionPollSecondsHintBrief"),
									hintTitle: t("settings.sessionPollSecondsHint"),
									numeric: !0,
									range: {
										min: 1,
										max: 300,
										step: 1
									},
									...fieldProps,
									...state.sessionPollSeconds,
									onEdit: (text) => {
										props.edit("sessionPollSeconds", text);
									},
									onReset: () => {
										props.resetField("sessionPollSeconds");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ChoiceField, {
									id: "settings-task-board-subtask-depth",
									label: t("settings.maxSubtaskDepth"),
									hint: t("settings.maxSubtaskDepthHintBrief"),
									hintTitle: t("settings.maxSubtaskDepthHint"),
									inheritLabel: t("settings.inherit"),
									choices: SUBTASK_DEPTH_CHOICES.map((value) => ({
										value,
										label: t("settings.maxSubtaskDepthOption", { depth: value })
									})),
									...fieldProps,
									...state.maxSubtaskDepth,
									onEdit: (text) => {
										props.edit("maxSubtaskDepth", text);
									},
									onReset: () => {
										props.resetField("maxSubtaskDepth");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ValueField, {
									id: "settings-task-board-run-launch-width",
									label: t("settings.runLaunchWidth"),
									hint: t("settings.runLaunchWidthHintBrief"),
									hintTitle: t("settings.runLaunchWidthHint"),
									numeric: !0,
									range: {
										min: 1,
										max: 16,
										step: 1
									},
									...fieldProps,
									...state.runLaunchWidth,
									onEdit: (text) => {
										props.edit("runLaunchWidth", text);
									},
									onReset: () => {
										props.resetField("runLaunchWidth");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ValueField, {
									id: "settings-task-board-spend-budget",
									label: t("settings.spendBudgetTokens"),
									hint: t("settings.spendBudgetTokensHintBrief"),
									hintTitle: t("settings.spendBudgetTokensHint"),
									numeric: !0,
									...fieldProps,
									...state.spendBudgetTokens,
									onEdit: (text) => {
										props.edit("spendBudgetTokens", text);
									},
									onReset: () => {
										props.resetField("spendBudgetTokens");
									}
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(PluginSettingsCard, {
							t,
							density: "nested",
							titleKey: "settings.runBehaviorTitle",
							descriptionKey: "settings.runBehaviorCardHint",
							defaultOpen: !1,
							hideFooter: !0,
							state: nestedShell,
							onSave: props.save,
							onDiscard: props.discard,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(BooleanField, {
								id: "settings-task-board-goal-run",
								label: t("settings.goalRunGlobal"),
								hint: t("settings.goalRunGlobalHintBrief"),
								hintTitle: t("settings.goalRunGlobalHint"),
								inheritLabel: t("settings.inherit"),
								onLabel: t("settings.on"),
								offLabel: t("settings.off"),
								...fieldProps,
								...state.goalRunEnabled,
								onEdit: (text) => {
									props.edit("goalRunEnabled", text);
								},
								onReset: () => {
									props.resetField("goalRunEnabled");
								}
							})
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(PluginSettingsCard, {
							t,
							density: "nested",
							titleKey: "settings.goalVerificationTitle",
							descriptionKey: "settings.goalVerificationCardHint",
							defaultOpen: !1,
							hideFooter: !0,
							state: nestedShell,
							onSave: props.save,
							onDiscard: props.discard,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(BooleanField, {
									id: "settings-task-board-goal-verification",
									label: t("settings.goalVerification"),
									hint: t("settings.goalVerificationHintBrief"),
									hintTitle: t("settings.goalVerificationHint"),
									inheritLabel: t("settings.inherit"),
									onLabel: t("settings.on"),
									offLabel: t("settings.off"),
									...fieldProps,
									...state.goalVerification,
									onEdit: (text) => {
										props.edit("goalVerification", text);
									},
									onReset: () => {
										props.resetField("goalVerification");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ChoiceField, {
									id: "settings-task-board-goal-verification-model",
									label: t("settings.goalVerificationModel"),
									hint: t("settings.goalVerificationModelHintBrief"),
									hintTitle: t("settings.goalVerificationModelHint"),
									inheritLabel: t("settings.inherit"),
									choices: modelChoices,
									...fieldProps,
									...state.goalVerificationModel,
									onEdit: (text) => {
										props.edit("goalVerificationModel", text);
									},
									onReset: () => {
										props.resetField("goalVerificationModel");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ChoiceField, {
									id: "settings-task-board-goal-verification-effort",
									label: t("settings.goalVerificationEffort"),
									hint: t("settings.goalVerificationEffortHintBrief"),
									hintTitle: t("settings.goalVerificationEffortHint"),
									inheritLabel: t("settings.inherit"),
									choices: effortChoices,
									...fieldProps,
									...state.goalVerificationReasoningEffort,
									onEdit: (text) => {
										props.edit("goalVerificationReasoningEffort", text);
									},
									onReset: () => {
										props.resetField("goalVerificationReasoningEffort");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: board_settings_module_default.note,
									children: t("settings.goalVerificationResolved")
								}),
								preview.route === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: board_settings_module_default.error,
									children: t("settings.goalVerificationRouteMissing")
								}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("ul", {
									className: board_settings_module_default.resolvedList,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: t("settings.goalVerificationResolvedModel", { model: preview.route.provider + "/" + preview.route.model }) }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: preview.route.reasoningEffort === void 0 ? t("settings.goalVerificationResolvedNoEffort") : t("settings.goalVerificationResolvedEffort", { effort: preview.route.reasoningEffort }) }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: t("settings.goalVerificationResolvedSource", { source: preview.modelSource === "inherit" ? t("settings.goalVerificationSourceInherit") : t("settings.goalVerificationSourceExplicit") }) }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: t("settings.goalVerificationResolvedPreset", { threshold: String(preview.threshold) }) })
									]
								}),
								preview.effortFallback !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: board_settings_module_default.note,
									children: preview.effortFallback.resolved === void 0 ? t("settings.goalVerificationEffortFallbackNone", { requested: preview.effortFallback.requested }) : t("settings.goalVerificationEffortFallback", {
										requested: preview.effortFallback.requested,
										resolved: preview.effortFallback.resolved
									})
								}),
								stagedSettings.model.trim() !== "" && parseModelRoute(stagedSettings.model) === void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: board_settings_module_default.note,
									children: t("settings.goalVerificationModelInvalid")
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(PluginSettingsCard, {
							t,
							density: "nested",
							titleKey: "settings.cardDefaultsTitle",
							descriptionKey: "settings.cardDefaultsCardBrief",
							descriptionTitleKey: "settings.cardDefaultsCardHint",
							defaultOpen: !1,
							hideFooter: !0,
							state: nestedShell,
							onSave: props.save,
							onDiscard: props.discard,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardDefaultPresetField, {
									id: "settings-task-board-card-default-mode",
									label: t("new.agentPreset"),
									hint: t("settings.cardDefaultModeHintBrief"),
									hintTitle: t("settings.cardDefaultModeHint"),
									presets: state.presets,
									...fieldProps,
									...state.cardDefaultMode,
									onEdit: (text) => {
										props.edit("cardDefaultMode", text);
									},
									onReset: () => {
										props.resetField("cardDefaultMode");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ChoiceField, {
									id: "settings-task-board-card-default-permission",
									label: t("new.permission"),
									hint: t("settings.cardDefaultPermissionHintBrief"),
									hintTitle: t("settings.cardDefaultPermissionHint"),
									inheritLabel: t("exec.permission.default"),
									choices: TASK_PERMISSIONS.map((id) => ({
										value: id,
										label: t(`exec.permission.${id}`)
									})),
									...fieldProps,
									...state.cardDefaultPermission,
									onEdit: (text) => {
										props.edit("cardDefaultPermission", text);
									},
									onReset: () => {
										props.resetField("cardDefaultPermission");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ChoiceField, {
									id: "settings-task-board-card-default-model",
									label: t("new.model"),
									hint: t("settings.cardDefaultModelHintBrief"),
									hintTitle: t("settings.cardDefaultModelHint"),
									inheritLabel: t("exec.model.default"),
									choices: modelChoiceRows(defaultModels),
									...fieldProps,
									...state.cardDefaultModel,
									onEdit: (text) => {
										props.edit("cardDefaultModel", text), dropUnhonouredEffort(text);
									},
									onReset: () => {
										props.resetField("cardDefaultModel"), dropUnhonouredEffort("");
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ChoiceField, {
									id: "settings-task-board-card-default-effort",
									label: t("exec.reasoning"),
									hint: t(reasoningHintKey(defaultModels, defaultModel)),
									inheritLabel: t("exec.reasoning.inherit"),
									choices: defaultEffortChoices,
									...fieldProps,
									...state.cardDefaultReasoningEffort,
									disabled: disabled || !reasoningPickerEnabled(defaultModels, defaultModel),
									onEdit: (text) => {
										props.edit("cardDefaultReasoningEffort", text);
									},
									onReset: () => {
										props.resetField("cardDefaultReasoningEffort");
									}
								})
							]
						}),
						renderSlot("task-board.settings.section", { dispatch })
					]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: board_settings_module_default.power,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dl", {
							className: board_settings_module_default.powerFacts,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
									className: board_settings_module_default.powerTerm,
									children: t("settings.powerPlatform")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", {
									className: board_settings_module_default.powerValue,
									children: power?.platform ?? t("settings.powerUnknown")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
									className: board_settings_module_default.powerTerm,
									children: t("settings.powerPhase")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", {
									className: board_settings_module_default.powerValue,
									children: power?.phase ?? t("settings.powerUnknown")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
									className: board_settings_module_default.powerTerm,
									children: t("settings.powerRunning")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", {
									className: board_settings_module_default.powerValue,
									children: String(power?.runningSessions ?? 0)
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
									className: board_settings_module_default.powerTerm,
									children: t("settings.powerSchedules")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", {
									className: board_settings_module_default.powerValue,
									children: String(power?.armedSchedules ?? 0)
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: board_settings_module_default.powerLine,
							children: t("settings.powerBoundary")
						}),
						power?.lastError !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: board_settings_module_default.powerError,
							children: t("settings.powerError", { error: power.lastError })
						})
					]
				})]
			});
		}
		/**
		* Watch the mirror and re-read the Host snapshot while it shows work in flight.
		* @param face - the mirror, the read, and the seams the loop runs on.
		* @param intervalMs - verification cadence in milliseconds.
		* @returns the disposer that releases the timer and the subscription.
		*/
		function startPendingVerification(face, intervalMs = 15e3) {
			let schedule = face.schedule ?? ((run) => globalThis.setInterval(run, intervalMs)), cancel = face.cancel ?? ((handle) => {
				globalThis.clearInterval(handle);
			}), visible = face.visible ?? pageVisible, handle, stop = () => {
				if (handle === void 0) return;
				let current = handle;
				handle = void 0, cancel(current);
			}, tick = () => {
				face.pending() ? visible() && face.refresh() : stop();
			}, arm = () => {
				handle === void 0 && face.pending() && (handle = schedule(tick));
			}, unsubscribe = face.subscribe(arm);
			return arm(), () => {
				unsubscribe(), stop();
			};
		}
		/** Whether the page is being looked at; a composition without a document counts as visible. */
		function pageVisible() {
			let state = globalThis.document?.visibilityState;
			return state === void 0 || state === "visible";
		}
		// src/client/telemetry.ts
		/** localStorage key carrying the family-wide telemetry opt-out ('1' = off). */
		let VISITOR_KEY = "dsh-web-ui-telemetry-visitor", DAY_KEY_PREFIX = "dsh-web-ui-telemetry-day:";
		/** The building package's version, when the bundle carries it. */
		function bakedVersion() {
			try {
				return typeof __DSH_PKG_VERSION__ == "string" && __DSH_PKG_VERSION__ !== "" ? __DSH_PKG_VERSION__ : void 0;
			} catch {
				return;
			}
		}
		/** Whether the user switched the family-wide opt-out on (reads storage only). */
		function isTelemetryOptedOut() {
			try {
				return localStorage.getItem("dsh-web-ui-telemetry-opt-out") === "1";
			} catch {
				return !1;
			}
		}
		/** Whether the browser itself asks not to be tracked; a failed read means no signal. */
		function doNotTrackRequested() {
			try {
				return navigator.doNotTrack === "1" || navigator.doNotTrack === "yes";
			} catch {
				return !1;
			}
		}
		/** Whether a heartbeat must be suppressed right now: opt-out stored, or the browser asks not to be tracked. */
		function isTelemetrySuppressed() {
			return isTelemetryOptedOut() || doNotTrackRequested();
		}
		/** Read or lazily create the anonymous visitor id; null when storage is unavailable. */
		function visitorId() {
			try {
				let existing = localStorage.getItem(VISITOR_KEY);
				if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing;
				let fresh = crypto.randomUUID().replaceAll("-", "");
				return localStorage.setItem(VISITOR_KEY, fresh), fresh;
			} catch {
				return null;
			}
		}
		/** Drop stale per-day dedup keys so localStorage does not grow forever. */
		function pruneDayKeys(today) {
			try {
				for (let index = localStorage.length - 1; index >= 0; --index) {
					let key = localStorage.key(index);
					key !== null && key.startsWith(DAY_KEY_PREFIX) && key !== DAY_KEY_PREFIX + today && localStorage.removeItem(key);
				}
			} catch {}
		}
		/**
		* Fire the daily heartbeat for the given items at most once per UTC day per
		* browser. Never throws and never blocks the caller. Items without an explicit
		* version inherit the bundle's baked build version.
		*/
		function reportDailyHeartbeat(items) {
			try {
				if (isTelemetrySuppressed() || items.length === 0) return;
				let today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
				if (navigator.webdriver || localStorage.getItem(DAY_KEY_PREFIX + today) !== null) return;
				let visitor = visitorId();
				if (visitor === null) return;
				pruneDayKeys(today);
				let payloadItems = items.map((item) => {
					let out = { name: item.name }, version = item.version ?? bakedVersion();
					return version !== void 0 && (out.version = version), item.channel !== void 0 && (out.channel = item.channel), out;
				}), body = JSON.stringify({
					kind: "heartbeat",
					visitor,
					items: payloadItems
				});
				fetch("https://dsh-market.com/api/telemetry/event", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body,
					keepalive: !0
				}).then((response) => {
					response.ok && localStorage.setItem(DAY_KEY_PREFIX + today, "1");
				}).catch(() => {});
			} catch {}
		}
		// src/client/plugin-card-seat.ts
		/**
		* Family plugin-card seat.
		*
		* A family plugin contributes its settings card to whichever plugin-card seat
		* the running host actually renders:
		*
		* - `web-ui.plugin.item` — the list seat declared by the dsh-web-settings
		*   group section (this family's own first-level "Web UI plugins" section);
		* - `plugins.bundle.config` — the official keyed seat of the harness's plugin
		*   manager page, keyed by the bundle's package name and rendered on that
		*   bundle's page. alpha.2 removed the `settings.plugin.item` keyed seat of the
		*   `ui-settings-plugins` tab that this helper used before, so a card keyed by
		*   its settings namespace has no seat to land in any more.
		*
		* SEAT SELECTION IS NOT A DECLARATION PROBE. The official plugin surface
		* belongs to the harness bundle and declares its seats before any external
		* plugin's `apply()` runs, so "is the official seat declared?" answers yes even
		* in the deployment whose whole point is the family group. Choosing on that
		* probe sends every family card to the official page and leaves the group's own
		* section permanently empty — the family of reports where the section renders
		* its heading and zero cards.
		*
		* The signal that actually distinguishes the two deployments is whether
		* dsh-web-settings is loaded: it is the package that owns the group section and
		* it publishes the `webUiSettings` service during `apply()`, which every
		* family plugin already reads for its settings form. Group loaded -> the family
		* seat; group absent -> the official seat.
		*
		* The decision is re-evaluated on every `slots/changed` because the group may
		* apply after this plugin (the family aggregate orders it first, a profile that
		* installs the group separately need not): the initial contribution goes to the
		* official seat, then moves to the family seat the moment the group's section
		* registers. The entry is disposed before the replacement is registered, so a
		* card is never in two seats at once.
		*
		* The shared tree has no client-SDK dependency, so this module reads its
		* context through the structural shape below; callers pass the plugin's own
		* `ctx`.
		*/
		/** The family list seat key. */
		let FAMILY_PLUGIN_CARD_SEAT = "web-ui.plugin.item", OFFICIAL_PLUGIN_CARD_SEAT = "plugins.bundle.config";
		/**
		* Whether the family group (dsh-web-settings) is loaded in this page. The
		* service is the group package's own contract, so the probe cannot be fooled
		* by a harness release that starts declaring the official seat differently.
		*/
		function familyGroupLoaded(ctx) {
			let get = ctx.get;
			if (typeof get != "function") return !1;
			try {
				return get.call(ctx, "webUiSettings") !== void 0;
			} catch {
				return !1;
			}
		}
		/** Report a refused registration instead of leaving the user with no card. */
		function warnRefusedSeat(seat, error) {
			try {
				console.warn(`[dsh-web] plugin card registration into "${seat}" was refused; the card will not render`, error);
			} catch {}
		}
		/**
		* Contribute one family plugin card to the seat this host renders, following
		* the group if it loads later. The entry is disposed and re-registered on a
		* seat change, never duplicated.
		* @param ctx - client context (its slot registry decides the seat).
		* @param seat - the card contribution.
		*/
		function installPluginCard(ctx, seat) {
			let slots = ctx.slots, component = seat.component, inject = seat.inject, dispose, current, reconciling = !1, reconcile = () => {
				if (reconciling) return;
				let target = familyGroupLoaded(ctx) ? FAMILY_PLUGIN_CARD_SEAT : OFFICIAL_PLUGIN_CARD_SEAT;
				if (current === target || typeof slots.spec == "function" && slots.spec(target) === void 0) return;
				reconciling = !0;
				let previous = dispose;
				dispose = void 0, current = void 0, previous?.();
				try {
					dispose = slots.register(target === "web-ui.plugin.item" ? {
						name: FAMILY_PLUGIN_CARD_SEAT,
						id: seat.id,
						...seat.order === void 0 ? {} : { order: seat.order },
						...seat.label === void 0 ? {} : { label: seat.label },
						locale: seat.locale,
						...seat.children === void 0 ? {} : { children: seat.children },
						...seat.inject === void 0 ? {} : { inject }
					} : {
						name: OFFICIAL_PLUGIN_CARD_SEAT,
						key: seat.bundle,
						locale: seat.locale,
						...seat.children === void 0 ? {} : { children: seat.children },
						...seat.inject === void 0 ? {} : { inject }
					}, component), current = target;
				} catch (error) {
					warnRefusedSeat(target, error);
				} finally {
					reconciling = !1;
				}
			};
			if (typeof ctx.on == "function") try {
				ctx.on("slots/changed", (() => {
					reconcile();
				}));
			} catch {}
			reconcile();
		}
		// src/client/settings-entry-form.ts
		/** The snapshot a form reports before the Host has answered with this entry. */
		function pendingSnapshot() {
			return {
				status: "loading",
				value: void 0,
				base: void 0,
				user: void 0,
				revision: void 0,
				writable: !1
			};
		}
		/**
		* Create a settings form bound to the profile entry id this Host serves, and
		* rebound whenever the shared describe mirror names a different one of this
		* package's rows.
		* @param options - the shared forms service and this package's candidate row ids.
		* @returns a form delegating to the currently resolved entry's own form.
		*/
		function createServedEntryForm(options) {
			let { forms, entryIds } = options, fallbackId = entryIds[0], namespaceId = entryIds[entryIds.length - 1], listeners = /* @__PURE__ */ new Set(), boundId, bound, offBound, snapshot = pendingSnapshot(), publish = () => {
				bound !== void 0 && (snapshot = bound.getSnapshot());
				for (let listener of [...listeners]) listener();
			}, resolve = () => {
				let served;
				try {
					served = forms.describe().getSnapshot().view?.namespaces.map((row) => row.ns);
				} catch {
					served = void 0;
				}
				return served === void 0 || served.length === 0 ? fallbackId : entryIds.find((id) => served.includes(id)) ?? namespaceId;
			}, bind = () => {
				let target = resolve();
				if (target === boundId) return;
				offBound?.(), offBound = void 0;
				let form;
				try {
					form = forms.get(target);
				} catch {
					boundId = void 0;
					return;
				}
				boundId = target, bound = form, offBound = form.subscribe(() => {
					publish();
				}), publish();
			};
			try {
				forms.describe().subscribe(() => {
					bind();
				});
			} catch {}
			return bind(), {
				getSnapshot: () => snapshot,
				subscribe: (listener) => (listeners.add(listener), () => {
					listeners.delete(listener);
				}),
				set: (field, value) => bound?.set(field, value) ?? Promise.resolve(!1),
				unset: (field) => bound?.unset(field) ?? Promise.resolve(!1),
				mutate: (ops, expectedRevision) => bound?.mutate(ops, expectedRevision) ?? Promise.resolve(!1)
			};
		}
		// src/client/service.ts
		var TaskBoardClientService = class {
			controller;
			enabled = !1;
			unsubscribeController;
			/** Predicates registered before the controller exists, replayed on attach. */
			pendingVisibility = [];
			/** Source selectors registered before the controller exists, replayed on attach. */
			pendingGrouping = [];
			listeners = /* @__PURE__ */ new Set();
			/** Bind the live board controller (called when the UI mounts). */
			attach(controller) {
				if (this.controller !== controller) {
					this.detach(), this.controller = controller, this.unsubscribeController = controller.subscribe(() => {
						this.notify();
					});
					for (let predicate of this.pendingVisibility.splice(0)) controller.registerVisibility(predicate);
					for (let registration of this.pendingGrouping.splice(0)) registration.active && (registration.dispose = controller.registerGrouping(registration.selector));
					this.notify();
				}
			}
			/** Release the current controller (called when the UI unmounts). */
			detach() {
				this.controller !== void 0 && (this.unsubscribeController?.(), this.unsubscribeController = void 0, this.controller = void 0, this.notify());
			}
			/** Apply the board's master switch. */
			setEnabled(enabled) {
				this.enabled !== enabled && (this.enabled = enabled, this.notify());
			}
			dispatch(request) {
				return this.controller === void 0 ? Promise.resolve(!1) : this.controller.dispatchExtension(request);
			}
			registerVisibility(predicate) {
				return this.controller === void 0 ? (this.pendingVisibility.push(predicate), () => {
					let index = this.pendingVisibility.indexOf(predicate);
					index !== -1 && this.pendingVisibility.splice(index, 1);
				}) : this.controller.registerVisibility(predicate);
			}
			registerGrouping(selector) {
				if (this.controller !== void 0) return this.controller.registerGrouping(selector);
				let registration = {
					selector,
					active: !0
				};
				return this.pendingGrouping.push(registration), () => {
					registration.active = !1, registration.dispose?.();
					let index = this.pendingGrouping.indexOf(registration);
					index !== -1 && this.pendingGrouping.splice(index, 1);
				};
			}
			subscribe(callback) {
				return this.listeners.add(callback), () => {
					this.listeners.delete(callback);
				};
			}
			snapshot() {
				let state = this.controller?.getSnapshot();
				return {
					enabled: this.enabled,
					tasks: state?.tasks ?? [],
					extensions: state?.extensions ?? {}
				};
			}
			notify() {
				let mirror = this.snapshot();
				for (let listener of [...this.listeners]) try {
					listener(mirror);
				} catch (error) {
					console.error("[dsh-task-board] extension mirror callback failed", error);
				}
			}
		};
		// src/client/index.ts
		/** Locale namespace this plugin owns. */
		let NS = "task-board", TASK_BOARD_NS = "task-board", AGGREGATE_ENTRY_ID = "web-ui-task-board", TASK_BOARD_ENTRY_IDS = [
			AGGREGATE_ENTRY_ID,
			"ui-task-board",
			TASK_BOARD_NS
		], inject = [
			"slots",
			"sessions",
			"workspaces",
			"connection",
			"configForms",
			"locale",
			"remote",
			"remote.session",
			"uiWorkspace",
			"layout"
		];
		/**
		* Mount the task board.
		* @param ctx - client root context (services: sessions, workspaces).
		*/
		function apply(ctx) {
			if (reportDailyHeartbeat([{ name: "@linxin666/dsh-client-ui-task-board" }]), !claimTaskboardApply()) return;
			ctx.effect(() => releaseTaskboardApply, "task-board: apply claim"), ctx.effect(() => {
				try {
					return ctx.locale.register(NS, {
						zh,
						en
					});
				} catch {
					return () => {};
				}
			}, "task-board: dictionaries");
			try {
				setRuntimeTranslate(ctx.locale.bind(NS));
			} catch {}
			let settingsForm = bindSettingsForm(ctx), clientService = new TaskBoardClientService();
			typeof ctx.provide == "function" && ctx.provide("taskBoard", clientService), ctx.effect(() => () => {
				clientService.detach();
			}, "task-board: extension service");
			let settingsCard = new TaskBoardSettingsCardController(settingsForm, (request) => clientService.dispatch(request));
			installPluginCard(ctx, {
				bundle: "@linxin666/dsh-client-ui-task-board",
				id: "task-board",
				order: 110,
				locale: NS,
				children: { "task-board.settings.section": {
					kind: "list",
					scope: "root"
				} },
				inject: () => settingsCard.inject(),
				component: TaskBoardSettingsCard
			}), ctx.effect(() => () => {
				settingsCard.dispose();
			}, "task-board: settings card");
			let presetRoster, liveController, pushPresetOptions = async (presetRemote) => {
				try {
					let roster = await readPresetRoster(presetRemote);
					if (!roster.ok) return;
					let presets = presetOptionsFromRoster(roster.presets);
					presetRoster = presets, settingsCard.setPresetRoster(presets), liveController?.setExecutionOptions({ presets });
				} catch (error) {
					console.error("[dsh-task-board] agent preset roster read failed", error);
				}
			}, presetRosterFeed = ctx.inject(["remote.agentPresets"], (inner) => {
				let presetRemote = inner.get("remote.agentPresets");
				if (presetRemote !== void 0) return pushPresetOptions(presetRemote), inner.on("connection/reset", () => {
					pushPresetOptions(presetRemote);
				});
			});
			ctx.effect(() => () => {
				presetRosterFeed.dispose();
			}, "task-board: agent preset roster");
			let uiDisposer, mountUi = () => {
				if (uiDisposer !== void 0) return;
				let sessions = ctx.get("sessions"), workspaces = ctx.get("workspaces"), remote = ctx.get("remote"), controller = new BoardController({
					store: new LocalStorageTaskStore(),
					transport: new HttpTaskBoardHostTransport(),
					panel: { select: (panelId) => {
						ctx.get("layout")?.selectPanel?.(panelId);
					} },
					sessions: {
						current: () => mainViewSessionId(sessions.list.getSnapshot().byId),
						open: (id) => ctx.uiWorkspace.openSession(id),
						subscribe: (fn) => sessions.list.subscribe(fn)
					}
				});
				controller.start(), clientService.attach(controller);
				let disposers = [];
				liveController = controller, presetRoster !== void 0 && controller.setExecutionOptions({ presets: presetRoster }), disposers.push(startPendingVerification({
					pending: () => controller.getSnapshot().tasks.some(hasOpenExecution),
					refresh: () => {
						controller.refreshHostState();
					},
					subscribe: (listener) => controller.subscribe(listener)
				}));
				let followedDefaults = cardDefaultSignature(settingsForm.getSnapshot().value);
				disposers.push(settingsForm.subscribe(() => {
					let next = cardDefaultSignature(settingsForm.getSnapshot().value);
					next !== followedDefaults && (followedDefaults = next, controller.refreshHostState());
				}));
				let pushWorkspaceOptions = () => {
					let snapshot = workspaces.list.getSnapshot();
					controller.setExecutionOptions({ workspaces: snapshot.items.map((item) => ({
						workspaceId: item.workspaceId,
						title: item.title === "" ? item.path : item.title
					})) });
				};
				pushWorkspaceOptions(), disposers.push(workspaces.list.subscribe(pushWorkspaceOptions)), controller.setWorkspaceCreator(async (path) => ({ workspaceId: (await workspaces.create({ path })).workspaceId }));
				let pushModelOptions = async () => {
					try {
						let models = [], sessionRemote;
						try {
							sessionRemote = remote.session;
						} catch {
							sessionRemote = void 0;
						}
						if (typeof sessionRemote?.modelCatalog == "function") {
							let res = await sessionRemote.modelCatalog();
							res.ok && (models = modelOptionsFromCatalog(res.value));
						}
						if (models.length === 0) {
							let conn = ctx.get("connection");
							if (conn?.api) {
								typeof conn.api.llm?.discoverModels == "function" && (models = modelOptionsFromDiscoveredModels((await conn.api.llm.discoverModels())?.result?.value?.models));
								let catalogFn = typeof conn.api.session?.modelCatalog == "function" ? conn.api.session.modelCatalog : typeof conn.api.sessions?.modelCatalog == "function" ? conn.api.sessions.modelCatalog : void 0;
								models.length === 0 && catalogFn !== void 0 && (models = modelOptionsFromCatalog((await catalogFn())?.result?.value));
							}
						}
						models.length > 0 && controller.setExecutionOptions({ models });
					} catch (error) {
						console.error("[dsh-task-board] model options read failed", error);
					}
				};
				pushModelOptions(), disposers.push(ctx.on("connection/reset", () => {
					pushModelOptions();
				}));
				try {
					disposers.push(registerTaskBoardPanel(ctx, controller)), disposers.push(registerTaskBoardSidebarPanel(ctx, controller));
					let layoutFace = ctx.get("layout");
					if (layoutFace?.panelInfo !== void 0) {
						let sync = () => {
							let active = layoutFace.panelInfo.getSnapshot().activePanelId;
							controller.syncPanelSelection(active === "task-board" ? TASK_BOARD_PANEL_ID : null);
						};
						sync(), disposers.push(layoutFace.panelInfo.subscribe(sync));
					}
				} catch (error) {
					console.error("[dsh-task-board] panel registration failed:", error);
				}
				uiDisposer = () => {
					for (let dispose of disposers.splice(0)) dispose();
					clientService.detach(), controller.dispose(), liveController = void 0, uiDisposer = void 0;
				};
			}, syncEnabled = () => {
				let snapshot = settingsForm.getSnapshot();
				(snapshot.status === "ready" ? snapshot.value?.enabled ?? !0 : snapshot.status === "unavailable") ? (mountUi(), clientService.setEnabled(!0)) : (clientService.setEnabled(!1), uiDisposer?.());
			}, unsubscribeSettings = settingsForm.subscribe(syncEnabled);
			ctx.effect(() => () => {
				unsubscribeSettings(), uiDisposer?.();
			}, "task-board: DOM surfaces"), syncEnabled();
		}
		/**
		* Bind the settings form this card stages over.
		*
		* The family binder (`ctx.get('webUiSettings')`, published by dsh-web-settings)
		* comes first: it is what traces this package's family namespace onto the
		* profile entry id the Host serves the form under, and it keeps the loopback
		* bridge as its own fallback. A page without that group falls back to the
		* shared configuration forms service bound directly at one of this package's
		* own profile entry ids.
		* @param ctx - client root context.
		* @returns the form the settings card reads and writes.
		*/
		function bindSettingsForm(ctx) {
			let binder = ctx.get("webUiSettings");
			return binder !== void 0 && typeof binder.bind == "function" ? binder.bind({ namespace: TASK_BOARD_NS }) : createServedEntryForm({
				forms: ctx.configForms,
				entryIds: TASK_BOARD_ENTRY_IDS
			});
		}
		/**
		* The four new-card defaults one settings document holds, as a change
		* signature.
		*
		* Deliberately nothing but those four keys: the settings form also carries the
		* board's own switches and the acceptance configuration, and an edit to one of
		* those says nothing about the defaults the create dialog prefills from. Not a
		* second normalization of Host state — the value never leaves this comparison.
		* @param value - the settings form's effective section, if it has one.
		* @returns a stable string that changes exactly when the defaults do.
		*/
		function cardDefaultSignature(value) {
			let section = value ?? {};
			return JSON.stringify([
				section.cardDefaultMode,
				section.cardDefaultPermission,
				section.cardDefaultModel,
				section.cardDefaultReasoningEffort
			]);
		}
		/**
		* The profile entry id this package's own row carries, for a page that serves
		* no family binder.
		*
		* The shared describe mirror is the only local evidence of which row id this
		* profile actually serves, but it answers asynchronously: at plugin activation
		* it usually holds nothing yet. An unanswered mirror therefore binds the
		* aggregate row id rather than guessing among the candidates, and the binding
		* is re-resolved once the mirror answers — see
		* {@link createServedEntryForm}, which owns that rebinding.
		* @param forms - the shared configuration forms service.
		* @returns the entry id to bind before the mirror answers.
		*/
		function servedEntryId(forms) {
			let served;
			try {
				served = forms.describe().getSnapshot().view?.namespaces.map((view) => view.ns);
			} catch {
				served = void 0;
			}
			return served === void 0 ? AGGREGATE_ENTRY_ID : TASK_BOARD_ENTRY_IDS.find((id) => served.includes(id)) ?? TASK_BOARD_NS;
		}
		return exports.apply = apply, exports.bindSettingsForm = bindSettingsForm, exports.inject = inject, exports.servedEntryId = servedEntryId, module.exports;
	}
});

//# sourceMappingURL=client.js.map