---
title: Connect a Discord bot
order: 6
---

You can connect your own Discord bot and have iEngineer post to a channel through it. When you join a
session, it posts who joined, the session, the track and the car. It also posts your schedules'
[turn alerts](/docs/scheduler/turn-alerts/).

## Before you start

- Your server's administrator has set `discord.secretKey` in the server's config. Without it the tab
  says Discord is not set up.
- The server has a public HTTPS address (`api.publicUrl`). Without it the bot can post, but its
  buttons do not work.
- You can manage the Discord server you want the bot in.

## 1. Add the token

In the [Discord developer portal](https://discord.com/developers/applications), create an
application, then copy its bot token (**Bot**, then **Reset Token**). Paste it on the **Discord** tab
and select **Connect**. See [Discord's documentation](https://discord.com/developers/docs/intro) if
you need help in the portal.

{% shot "discord-token", "Connecting a bot" %}

The token is stored encrypted and is never shown again.

## 2. Set the interactions endpoint

Copy the URL under **Interactions endpoint**. In the portal, under **General Information**, paste it
as the **Interactions Endpoint URL** and save. The tab then says Discord reached the endpoint.

## 3. Install the bot

Follow the **Install** link and add the bot to your Discord server. It asks to view channels and send
messages.

## 4. Choose where posts go

Pick the **Server** and **Channel**, then **Save**.

## 5. Test it

Select **Send test**, then press **Confirm** on the message in Discord. The tab shows who confirmed
it.

{% shot "discord-setup", "A bot that is set up and tested" %}

## Replace or disconnect

- **Replace token** when you reset it in the portal, or when the tab says Discord refused it.
- **Disconnect** makes iEngineer forget the token and stop posting. The application stays in your
  Discord account.
