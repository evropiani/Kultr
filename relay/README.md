# Kultr's messenger

Carries messages between one person's Kultr apps, for
[Play on device](../docs/PLAY-ON-DEVICE.md): the tap on the phone that pauses
the computer. It runs on Cloudflare Workers' free plan.

It can't read what it carries. The apps encrypt every message with a key that
never comes here, and no server address, login or song file passes through.
Nothing is stored and nothing is logged.

```sh
npm ci
npm test       # runs it on this computer and talks to it
npm run dev    # ws://127.0.0.1:8787
```

Changes on `main` go online by themselves
([messenger.yml](../.github/workflows/messenger.yml)), with the repository's
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets.

## Your own messenger

Kultr uses this one unless told otherwise, so there is nothing to set up. To
run your own, deploy this folder to your Cloudflare account
(`npx wrangler deploy`) and build Kultr with
`KULTR_MESSENGER=wss://your-messenger.example.workers.dev`.
