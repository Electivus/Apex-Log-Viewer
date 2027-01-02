# Triage Labels

The skills speak in terms of canonical triage roles. This file maps those roles to the label strings this repo's issue tracker uses. Every triaged issue carries one state label and one category label.

## State roles

| Role in mattpocock/skills | Label in our tracker | Meaning                                  |
| ------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`            | `status: triage`     | Maintainer needs to evaluate this issue  |
| `needs-info`              | `status: needs info` | Waiting on reporter for more information |
| `ready-for-agent`         | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`         | `ready-for-human`    | Requires human implementation            |
| `wontfix`                 | `wontfix`            | Will not be actioned                     |

## Category roles

| Role in mattpocock/skills | Label in our tracker | Meaning                    |
| ------------------------- | -------------------- | -------------------------- |
| `bug`                     | `type: bug`          | Something is broken        |
| `enhancement`             | `type: enhancement`  | New feature or improvement |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from these tables. Quote a label that contains a space: `gh issue edit <number> --add-label "status: triage"`.

Edit the "Label in our tracker" column to match whatever vocabulary you actually use.
