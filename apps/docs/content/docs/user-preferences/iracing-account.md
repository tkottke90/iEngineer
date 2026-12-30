---
title: Link your iRacing account
order: 2
---

Linking tells iEngineer which iRacing driver you are, so the sessions you drive show up as yours.

## Link it

You don't type your iRacing ID. The desktop app reports it.

1. [Install the desktop app](/docs/installation-setup/desktop-app/) on your racing PC.
2. In the app, enter your server's address under **Server URL**, save it, and select **Sign in**.
   Your browser opens to finish signing in.
3. Join a session in iRacing.

If your account has no iRacing ID yet, and nobody else has linked that one, it is linked on its own.
A replayed telemetry file does not link anything.

{% shot "iracing-linked", "A linked iRacing account" %}

## A different account was detected

If your PC runs a different iRacing account from the one you linked, for example a teammate's,
iEngineer asks first. A dot on your avatar tells you it is waiting.

{% shot "iracing-pending", "Choosing whether to use a detected account" %}

- **Use this account** replaces your linked ID. Sessions that were yours only through the old ID are
  no longer listed for you.
- **Dismiss** keeps the ID you have.

## The account is linked to someone else

The message says the account is linked to another user. **Use this account** moves it to you, because
running it in a session is proof that it's yours. Only do this if it is your account: the other user
loses the link.

## Clear it

Select **Clear** and confirm.

- Sessions already found stay yours.
- The ID no longer adds new sessions to you. Sessions sent by your own desktop app are still yours.
- If your PC runs that account again, it can be linked again.
