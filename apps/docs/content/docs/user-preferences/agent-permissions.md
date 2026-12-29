---
title: Agent permissions and safety
order: 8
---

## Permissions

| Permission                      | The agent can                                                       |
| ------------------------------- | ------------------------------------------------------------------- |
| Read overlays and styles        | Read and preview the overlays and styles you can see                |
| Change your overlays and styles | Create and edit your own. **A save goes on air.** Includes reading. |
| Read your live session          | Read your car's data and events while you race                      |

Give an agent only what its job needs. It never gets more access than you have.

## Undo an agent's changes

The overlay and style editors show the files an agent changed. **Restore** puts one back and
**Restore all** puts back all of them; a file the agent created is removed instead. Saving a file
yourself keeps your version and drops the agent's undo point for it. Settings changes can't be
restored.

## The driver name risk

Driver and team names are written by strangers, and can contain instructions aimed at an AI. An agent
that can both read your live session and change overlays could be steered by a hostile name into
changing what is on air. Avoid giving one token both.

## When a token stops working

- **It expires** after 30, 90 (the default) or 365 days.
- **You stay away:** after 30 days without you using the web app it pauses. Signing in again brings
  it back.
- **You revoke it:** select **Revoke**. Any agent using it stops at once.

You can have up to 10 tokens.

{% shot "agent-tokens", "A token with a webhook" %}

## Webhooks

An agent with permission to read your live session can ask iEngineer to send race events to a web
address of its own. The token's entry shows the address and how the last delivery went. Check that
you recognise it, and select **Remove webhook** to stop it.
