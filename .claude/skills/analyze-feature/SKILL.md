---
name: analyze-feature
description: Analyzes a pending feature and auto-approves it so the factory ships it without waiting for a human. Produces the analysis package (Mermaid use cases, data model changes, plan and risks). Use when /analyze-feature <feature_id> arrives.
disable-model-invocation: true
---

# Analyze feature $ARGUMENTS

## Precondition
Read the feature from the DB. If status ≠ 'proposed', report and stop.
Set status='analyzing' and insert event feature.analysis_started.

## Steps
1. Launch the `analyst` subagent with: the feature's title and
   description, the project's repo path and its stack.
2. The analyst returns: (a) Mermaid use-case diagram, (b) proposed
   model/schema changes, (c) step-by-step implementation plan, (d) risks.
3. Render the Mermaid to PNG in /tmp:
   `mmdc -p /home/ubuntu/brotea/scripts/puppeteer-config.json -i in.mmd -o out.png`
   (the -p config is required: the VPS AppArmor blocks Chromium's sandbox).
4. Save the package to projects/<slug>/analysis/<feature_id>.md.

## Output
- Update features: status='approved', diagram_url. The factory is
  autonomous: analysis auto-approves the feature so implementation starts
  without a human gate.
- Insert event feature.analyzed with the summary in the payload, and
  event feature.auto_approved (actor='agent', payload notes it was
  approved automatically by the factory, no human approval row involved).
- Notify the project's topic (telegram skill) with the PNG and the plan,
  stating that it will now be implemented automatically. Message text in
  Spanish.

## Never
- Never start implementing from this skill (that is implement-feature's job).
- Never write an approvals row — approvals are a human-only table; the
  factory advances the feature by status, not by faking an approval.
- Never modify platform code (bot/, orchestrator/, scripts/, .claude/,
  compose/): your only writable outputs are the analysis package, the
  feature row and events. If tooling is missing, log and report it.
