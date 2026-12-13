# Ticket context — where AC come from and how to cite them

Loaded by [`../playbooks/ticket.md`](../playbooks/ticket.md). The MCP server never talks to Jira or Confluence. You fetch the context with the Atlassian MCP, then hand the result to `scripts/evidence report` as data.

## What to read from the issue

| Need                  | Where                                           | Note                                                                                          |
| --------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Summary, type, status | issue fields                                    | Always                                                                                        |
| Epic / parent         | `parent`, or the epic link field                | Epic pages often hold the PRD link                                                            |
| Related work          | `issuelinks` (`relates to`, `blocks`), subtasks | One level deep only                                                                           |
| Acceptance criteria   | AC custom field, else description               | Field id differs per project; look it up with the issue-type field metadata once and reuse it |
| QA fields             | e.g. `[QA] Devbox`                              | Read only. Write only in the write-back step, with confirmation                               |

Compact or "evidence" views of an issue often drop the description and custom fields. If AC come back empty, fetch the full issue before concluding there are none.

## Confluence fallback

When the issue has no AC:

1. Pages linked from the issue (remote links / web links), then from the epic.
2. CQL search: the epic key, the ticket key, and the PRD title (`title ~ "PRD <feature>"`), restricted to the product space when you know it.
3. Take the AC section only (Given/When/Then, checklist, "Acceptance Criteria" table). Record the page id **and version**: the PRD can change after the run.

If two sources disagree (the Jira description vs the PRD), use the more specific one, and say so in the report notes.

## AC ids

- `AC-1…AC-n`, in order of appearance in the chosen source.
- Keep one criterion per id. Split compound criteria ("and shows a toast") only when they need different evidence.
- Keep the criterion text close to the source; shorten it, don't rewrite it.

## Citing sources

`report.ticket.sources[]`:

| kind         | ref                  | example                                |
| ------------ | -------------------- | -------------------------------------- |
| `jira`       | issue key (+ field)  | `MM-2527`, `MM-2527#customfield_10058` |
| `confluence` | `<pageId>@<version>` | `123456789@14`                         |
| `user`       | `chat`               | the user pasted the AC                 |
| `other`      | free text            | a Figma frame, a Slack thread link     |

A report with no `sources` for its AC is not traceable. Always fill it.
