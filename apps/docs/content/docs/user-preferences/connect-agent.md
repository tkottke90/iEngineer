---
title: Connect an AI agent
order: 7
---

An AI agent such as Claude can work on your overlays and read your live session. You give it a token
that carries only the permissions you choose. Read
[Agent permissions and safety](/docs/user-preferences/agent-permissions/) before you tick them.

## Make a token

1. Open the **Agents** tab.
2. Under **New token**, name the agent it is for.
3. Tick its permissions and choose when it expires.
4. Select **Make token**.

{% shot "agent-new-token", "A new token with every permission" %}

Copy the token straight away. It is not shown again. If you lose it, revoke it and make another.

{% shot "agent-token-created", "The new token, shown once (not a real one)" %}

## Connect the agent

The server's address is shown under **Connecting an agent**. It ends in `/mcp`.

**Claude Code:** select **Copy Claude Code command** and run it in your terminal. It looks like this:

```bash
claude mcp add --transport http iengineer https://your-server.example/mcp --header "Authorization: Bearer <token>"
```

**A Claude connector:** add a custom connector with the server's address and the header
`Authorization: Bearer <token>`.

Do **not** add your token to a connector on a Claude Team or Enterprise plan. Every member shares
that connector, and would act as you.
