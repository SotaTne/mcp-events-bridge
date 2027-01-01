# How we test

English | [日本語](testing-ja.md)

> The Japanese version is the original. Where the two differ, it decides.

This document decides where a test goes, what it compares with, and when to delete it. The reason to add a test at all is in the [design principles](principles.md#tests).

The titles of the scenes in `tests` are in Japanese. Those quoted here are translated.

## Standard MCP Events say what is correct

The goal of this polyfill is that agents without MCP Events support can use events as if they had it. So we do not decide by ourselves what to expect, but first compare with a standard client.

`tests/parity-e2e` runs the same scene on the same server in these two ways, and checks that the result is the same:

- **standard**: the client of the SDK, which supports MCP Events
- **polyfill**: an agent that knows nothing of MCP Events, and only calls ordinary tools

If only the polyfill fails, it differs from the standard. If both fail, the scene is written wrong, or we believed something about the standard that is not so.

## Where a test goes

Go through these from the top, and take the first that fits.

1. **One part is enough to check it** → `name.test.ts`, next to `src/name.ts`. Import the part directly even if it is not public. Move and delete the test together with it.
2. **A standard client can try the same scene** → `tests/parity-e2e`.
3. **A standard client has no such thing, and it only shows once the parts are connected** → `tests/polyfill-only-e2e`. Whether it runs on Workers is checked here too. Run that on Workers alone, as the features of Node are available inside Vitest.
4. **Whether an example app works** → the `src` of that example. Check only the uses its README describes, and leave the details of the polyfill to the three above.

In 3, use only what is public, as an application would. When unsure, try 2 first. A test of the polyfill alone does not notice when it departs from the standard.

When you change the description of a tool or the text of an error, also connect a real agent, and ask it in ordinary words. The agents in the tests call tools as they were told to, so they do not notice a text that is misunderstood. Claude Code once read the error "add it to `muse.jsonl`", and went looking for that file of the server on the user's own computer.

## What to put together

Put tests in the same file or folder when one of these is true:

- **They change for the same reason.** When one part of the specification changes, you fix them together.
- **They have to be checked together.** When you change one, you cannot be sure of the others without looking at them.

This is so that whoever opens the file sees at once what else to look at. Using the same part, or the same setup code, is not reason enough.

For example, the tests for remembering, using and forgetting the position to go on from are in one place. Even a change only to how it is forgotten affects where the next subscription starts.

If one change has you fixing files all over, they are split too far. If unrelated tests gather in one file, too much has been put together.

## When it differs from the standard

Before you change a test to fit the result, decide which of these it is:

- **Fix it**: put the scene in the same PR as the fix. Do not bring a failing test into main. First find out why the unit tests did not notice the mistake: is there no test, or does one take the wrong behavior for correct? Then start by fixing the unit tests. Assume that where there is one mistake there are more nearby, and check the logic around it.
- **Keep the difference on purpose**: write it in `intended-differences.test.ts`, with both results side by side. Also check what to do with the polyfill to go on from there.

For example, a standard client renews a webhook subscription by itself before it expires. With the polyfill, the agent subscribes again. We decided not to have a process that keeps running just to renew.

Any difference that is not in this file is treated as a mistake when found.

Of what a standard client hands to the application, we do not compare these two:

- **The `cursor` of an event**: the bridge remembers the position of a subscription, and does not hand it to the agent. With poll there is one for the answer, not one for each event.
- **The `deliveryStatus` of a webhook**: it tells whether an outside URL is being reached. The webhooks of the bridge do not go outside, and `onError` is told when an event cannot be stored.

Takeovers and interference by other users go into `other-users.test.ts` in `tests/polyfill-only-e2e`. When you change how subscriptions or storage work, add the attacks you can think of. For each test you add, open that very hole in the code, and see the test fail.

Limits that cannot be compared, as the standard has no such operation, go into `limits.test.ts` in `tests/polyfill-only-e2e`. Here too, check not only what cannot be done, but also what to do instead.

## How to write a scene

- **Make things go wrong on the server side.** `app/server.ts` causes the errors, lost connections and restarts. If each receiver had its own way of causing them, it would be no comparison.
- **Make the title a situation of somebody who uses this.** Say what happens and what comes of it, as in "Even after a 503, the rest arrives once it works again".
- **Let the test say why it is there.** Pass `compare` the ids of the official requirements it checks (`meets`), or a reason of our own (`because`). Borrow only the scenes from the official tests, and do not copy their code.
- **Do not check what only the SDK does.** If a test does not fail when the code of the polyfill is broken, as with the format of signatures or the time between retries, leave it to the tests of the SDK.

## Nothing missing from the official requirements, and nothing extra

Tests look at whether it works correctly. This looks at whether the tests overlook something. As that is another question, it has its own folder, `tests/parity-e2e/requirements`, and its own command.

The [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) lists the behavior to keep to, each with an id. We sort every one of them into either "tested" or "left out for a reason". `pnpm requirements:check` fails when a requirement is in neither, or when a test has no grounds.

This command does not run the tests. It reads the results that `pnpm test` saved. So after changing a test, run `pnpm test` first, or you will not notice the change in the old results. CI always runs both, in that order.

Only `requirements` knows the requirements and the grounds. The tests of the scenes use nothing from it but `compare`. `app`, which has the server and the agents, does not use `requirements`.

The only settings written by hand are in `requirements/config.ts`.

- **Compare with something else**: change the repository, the commit, the location of the file or the prefix of the ids, and run `pnpm requirements:update`. It shows which requirements were added, removed or changed. An added one keeps failing until you write a test or a reason.
- **Leave one out**: write the reason in `untested`. Write what you found by trying it once, not a guess. Break the code it is about. If only that test notices, keep the test. If others notice too, write which ones, and leave it out.

Do not edit `official.json` by hand. `pnpm requirements:update:check` checks that it is the same as the official one. That needs the network, as it fetches from there. So CI runs it only for PRs that change `tests/parity-e2e/requirements`.

All this guarantees is that no requirement was overlooked. It cannot tell whether a test really checks its requirement. Before you write an id, break the code and see the test fail.

## When you add or delete one

- **After adding, run `pnpm test` and `pnpm requirements:check`.** Only the results of all the tests together show correctly what was skipped or missed.
- **Before deleting, check that something takes its place.** Put the mistake that the test would notice into the code on purpose, and see a remaining test fail. A similar title is not enough to count as a replacement.
