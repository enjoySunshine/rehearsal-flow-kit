"use strict";

const fs = require("fs");
const path = require("path");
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

function say(label, line) {
  process.stdout.write(label + " " + String(line).replace(/\n/g, "") + "\n");
}

function doorPlay() {
  const story = new Compiler(doorSrc).Compile();
  const enter = (flow) => {
    story.SwitchFlow(flow);
    story.ChoosePathString("door");
    return story.Continue();
  };
  say("甲场第一次进门", enter("A"));
  say("甲场第二次进门", enter("A"));
  say("乙场第一次进门", enter("B"));
  say("甲场再进门", enter("A"));
  const alone = new Compiler(doorSrc).Compile();
  alone.ChoosePathString("door");
  say("单场第一次", alone.Continue());
  alone.ChoosePathString("door");
  say("单场第二次", alone.Continue());
}

function turnPlay() {
  const story = new Compiler(turnSrc).Compile();
  const go = (flow, knot) => {
    story.SwitchFlow(flow);
    story.ChoosePathString(knot);
    return story.Continue();
  };
  say("甲场记号", go("A", "mark"));
  say("乙场别处", go("B", "other"));
  say("乙场再别处", go("B", "other"));
  say("甲场发问", go("A", "ask"));
  say("乙场发问", go("B", "ask"));
  const alone = new Compiler(turnSrc).Compile();
  alone.ChoosePathString("mark");
  alone.Continue();
  alone.ChoosePathString("other");
  alone.Continue();
  alone.ChoosePathString("ask");
  say("单场发问", alone.Continue());
  const fresh = new Compiler(turnSrc).Compile();
  fresh.ChoosePathString("ask");
  say("从没进过", fresh.Continue());
}

function oldSave() {
  const saved = fs.readFileSync(path.join(__dirname, "old-door.json"), "utf8");
  const story = new Compiler(doorSrc).Compile();
  story.state.LoadJson(saved);
  story.SwitchFlow("B");
  story.ChoosePathString("door");
  say("旧档乙场进门", story.Continue());
  story.SwitchFlow("A");
  story.ChoosePathString("door");
  say("旧档甲场再进", story.Continue());
}

doorPlay();
turnPlay();
oldSave();
