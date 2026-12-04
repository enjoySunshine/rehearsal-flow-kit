"use strict";

// End-to-end acceptance checks for the per-scene (per-SwitchFlow) bookkeeping
// fix. Run after compiling the TypeScript sources:
//   npx tsc -p ./   (or: npm run build)
//   node script/verify-scenes.js
//
// It checks the words the play actually speaks, plus the save/load and
// CopyStateForBackgroundThreadSave paths described in the task.

const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { execFileSync } = require("child_process");
const { Compiler } = require("../compiler/Compiler");

const doorSrc = [
  "=== door ===",
  "{ door > 1: 又来了 | 第一次 }",
  "-> END",
  "",
].join("\n");

const turnSrc = [
  "=== mark ===",
  "记下",
  "-> END",
  "=== ask ===",
  "问 { TURNS_SINCE(-> mark) }",
  "-> END",
  "=== other ===",
  "别处",
  "-> END",
  "",
].join("\n");

// All four segments in one story, so a single save carries both scenes.
const combinedSrc = [doorSrc, turnSrc].join("\n");

let passed = 0;
function check(label, actual, expected) {
  const ok = actual === expected;
  process.stdout.write(
    (ok ? "PASS " : "FAIL ") +
      label +
      " => " +
      JSON.stringify(actual) +
      (ok ? "" : " (expected " + JSON.stringify(expected) + ")") +
      "\n"
  );
  assert.strictEqual(actual, expected, label);
  passed++;
}

function compile(src) {
  return new Compiler(src).Compile();
}

function speak(story, flow, knot) {
  story.SwitchFlow(flow);
  story.ChoosePathString(knot);
  return String(story.Continue()).replace(/\n/g, "");
}

function runRehearsalScript() {
  const out = execFileSync(process.execPath, [
    path.join(__dirname, "rehearsal.js"),
  ]).toString("utf8");
  const lines = out.split("\n").filter((l) => l.length > 0);
  const expected = [
    "甲场第一次进门 第一次",
    "甲场第二次进门 又来了",
    "乙场第一次进门 第一次",
    "甲场再进门 又来了",
    "单场第一次 第一次",
    "单场第二次 又来了",
    "甲场记号 记下",
    "乙场别处 别处",
    "乙场再别处 别处",
    "甲场发问 问 1",
    "乙场发问 问 -1",
    "单场发问 问 2",
    "从没进过 问 -1",
    "旧档乙场进门 又来了",
    "旧档甲场再进 又来了",
  ];
  check("script/rehearsal.js 15 lines", lines.join("|"), expected.join("|"));
}

function inMemoryIsolation() {
  const story = compile(combinedSrc);
  check("内存-甲场第一次进门", speak(story, "A", "door"), "第一次");
  check("内存-甲场第二次进门", speak(story, "A", "door"), "又来了");
  check("内存-乙场第一次进门", speak(story, "B", "door"), "第一次");
  check("内存-甲场再进门", speak(story, "A", "door"), "又来了");

  const turn = compile(turnSrc);
  check("内存-甲场记号", speak(turn, "A", "mark"), "记下");
  check("内存-乙场别处", speak(turn, "B", "other"), "别处");
  check("内存-乙场再别处", speak(turn, "B", "other"), "别处");
  check("内存-甲场发问(乙两次别处不串轮次)", speak(turn, "A", "ask"), "问 1");
  check("内存-乙场发问(没走过mark)", speak(turn, "B", "ask"), "问 -1");

  const alone = compile(turnSrc);
  alone.ChoosePathString("mark");
  alone.Continue();
  alone.ChoosePathString("other");
  alone.Continue();
  alone.ChoosePathString("ask");
  check("单场发问保持 问 2", String(alone.Continue()).replace(/\n/g, ""), "问 2");

  const fresh = compile(turnSrc);
  fresh.ChoosePathString("ask");
  check("从没进过 mark 保持 问 -1", String(fresh.Continue()).replace(/\n/g, ""), "问 -1");
}

function saveLoadRoundTripAtCheckpoint() {
  // New rehearsal: walk the two scenes separately up to the point where A has
  // entered twice + marked, and B has gone elsewhere twice (B parked, no
  // door entry yet, A has not asked yet). Persist with the existing ToJson and
  // read the string back in a brand-new story via LoadJson.
  const story = compile(combinedSrc);
  check("存档前-A第一次", speak(story, "A", "door"), "第一次");
  check("存档前-A第二次", speak(story, "A", "door"), "又来了");
  check("存档前-A记号", speak(story, "A", "mark"), "记下");
  check("存档前-B别处1", speak(story, "B", "other"), "别处");
  check("存档前-B别处2", speak(story, "B", "other"), "别处");
  check("存档前-当前停在乙场", story.state.currentFlowName, "B");

  const json = story.state.ToJson();
  const saved = JSON.parse(json);
  check("新存档版本为 v11", saved.inkSaveVersion, 11);
  check("新存档-A的door次数独立为2", saved.flows.A.visitCounts.door, 2);
  check("新存档-B还没有door记录", saved.flows.B.visitCounts.door, undefined);
  check(
    "新存档-A的mark轮次已记录",
    typeof saved.flows.A.turnIndices.mark === "number",
    true
  );
  check("新存档-B没有mark轮次", saved.flows.B.turnIndices.mark, undefined);

  const restored = compile(combinedSrc);
  restored.state.LoadJson(json);
  check("读回-当前流程仍是B", restored.state.currentFlowName, "B");

  // The exact lines from the requirement, spoken after reading the archive:
  check("读回-乙场第一次进门", speak(restored, "B", "door"), "第一次");
  check("读回-甲场发问", speak(restored, "A", "ask"), "问 1");
  check("读回-甲场第三次进门仍是又来了", speak(restored, "A", "door"), "又来了");
  check("读回-乙场发问仍为-1", speak(restored, "B", "ask"), "问 -1");

  // Re-serialising the restored state must keep the per-flow ledgers.
  const reJson = JSON.parse(restored.state.ToJson());
  check("再存档-A door=3", reJson.flows.A.visitCounts.door, 3);
  check("再存档-B door=1", reJson.flows.B.visitCounts.door, 1);
}

function fullRunRoundTrip() {
  // Walk every action of both scenes first, save the finished two-scene
  // rehearsal, and verify the persisted counters match the in-memory ones and
  // keep driving the correct words in a new story.
  const story = compile(combinedSrc);
  speak(story, "A", "door");
  speak(story, "A", "door");
  speak(story, "B", "door");
  speak(story, "A", "mark");
  speak(story, "B", "other");
  speak(story, "B", "other");
  check("全程-A发问", speak(story, "A", "ask"), "问 1");
  check("全程-B发问", speak(story, "B", "ask"), "问 -1");

  const json = story.state.ToJson();
  const saved = JSON.parse(json);
  check("全程存档-A door=2", saved.flows.A.visitCounts.door, 2);
  check("全程存档-B door=1", saved.flows.B.visitCounts.door, 1);

  const restored = compile(combinedSrc);
  restored.state.LoadJson(json);

  // B already has one door visit in the archive: its next entry is "again".
  check("全程读回-B再次进门", speak(restored, "B", "door"), "又来了");
  // A's ask turns the counter one more step; the delta since A's mark is the
  // same per-flow bookkeeping (never the B turns).
  const aAskAgain = speak(restored, "A", "ask");
  assert.ok(
    aAskAgain === "问 2",
    "A ask after one more A turn should be 问 2, got " + aAskAgain
  );
  passed++;
  process.stdout.write("PASS 全程读回-A再发问按A自己轮次 => " + aAskAgain + "\n");
}

function backgroundCopy() {
  // The stage manager calls CopyStateForBackgroundThreadSave while scene B is
  // parked, serialises the copied state, and reads that archive back in a new
  // story. The two scenes' counts must not cross.
  const story = compile(combinedSrc);
  speak(story, "A", "door");
  speak(story, "A", "door");
  speak(story, "A", "mark");
  speak(story, "B", "other");
  speak(story, "B", "other");
  check("抄档前-乙场停着", story.state.currentFlowName, "B");

  const copiedState = story.CopyStateForBackgroundThreadSave();
  const copiedJson = copiedState.ToJson();
  const copied = JSON.parse(copiedJson);
  check("抄档-A door=2", copied.flows.A.visitCounts.door, 2);
  check("抄档-B无door", copied.flows.B.visitCounts.door, undefined);
  check("抄档-A有mark轮次", typeof copied.flows.A.turnIndices.mark, "number");
  check("抄档-B无mark轮次", copied.flows.B.turnIndices.mark, undefined);

  const restored = compile(combinedSrc);
  restored.state.LoadJson(copiedJson);
  check("抄档读回-乙场第一次进门", speak(restored, "B", "door"), "第一次");
  check("抄档读回-甲场发问", speak(restored, "A", "ask"), "问 1");
  check("抄档读回-甲场再进门", speak(restored, "A", "door"), "又来了");
  check("抄档读回-乙场发问", speak(restored, "B", "ask"), "问 -1");

  // The state the live story switched to (the patch copy) must serialize the
  // same isolated ledgers.
  const liveCopyJson = story.state.ToJson();
  const liveCopy = JSON.parse(liveCopyJson);
  check("补丁副本-A door=2", liveCopy.flows.A.visitCounts.door, 2);
  check("补丁副本-B other轮次已保留", typeof liveCopy.flows.B.turnIndices, "object");
}

function oldSaveCompatibility() {
  const saved = fs.readFileSync(
    path.join(__dirname, "old-door.json"),
    "utf8"
  );
  const parsed = JSON.parse(saved);
  check("旧档版本仍是v10", parsed.inkSaveVersion, 10);

  const story = compile(doorSrc);
  story.state.LoadJson(saved);
  story.SwitchFlow("B");
  story.ChoosePathString("door");
  check("旧档-乙场进门照旧档次数念", String(story.Continue()).replace(/\n/g, ""), "又来了");
  story.SwitchFlow("A");
  story.ChoosePathString("door");
  check("旧档-甲场再进照旧档次数念", String(story.Continue()).replace(/\n/g, ""), "又来了");

  // The legacy archive keeps the shared ledger if it is re-serialised.
  const reSaved = JSON.parse(story.state.ToJson());
  check("旧档再存档仍标v10", reSaved.inkSaveVersion, 10);
  check("旧档共享door计数延续", reSaved.visitCounts.door, 3);
}

try {
  runRehearsalScript();
  inMemoryIsolation();
  saveLoadRoundTripAtCheckpoint();
  fullRunRoundTrip();
  backgroundCopy();
  oldSaveCompatibility();
  process.stdout.write("\nALL " + passed + " CHECKS PASSED\n");
} catch (e) {
  process.stderr.write("\nVERIFY FAILED: " + (e && e.stack ? e.stack : e) + "\n");
  process.exit(1);
}
