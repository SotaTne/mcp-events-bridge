# Design principles

English | [日本語](principles-ja.md)

> The Japanese version is the original. Where the two differ, it decides.

What we go by when we decide something in this project. The same goes for people and for agents.

Each principle comes with no more than one example, of something that really happened here. The words are in [terms](terms.md), how things are built now is in [architecture](architecture.md), and the rules for using it safely are in [security](security.md). None of that is repeated here.

## Design

### If it sounds wrong read aloud, it is not finished

Even if it works, the design is not finished. Write a conversation in the words of the people who use it, and see if you can have the same conversation by following the code.

> "That message just now failed. Will no more events come?"
>
> "They will. Only that one failed, and the subscription goes on."
>
> "Then let's send just that one again."

"Did a message fail?" and "is the subscription over?" are two questions. If both are reported as the same error, nobody can have this conversation. So we report them in two places.

### Hard to read or hard to write is a design problem

You know what you want to do, but cannot write it plainly. Or you change one decision, and have to edit many places. Either way, look at the design before the wording of the code.

Structure added to keep to a principle needs a reason too. If something simpler keeps the same behavior and intent, choose that.

### One word for one concept, one meaning for one word

Use the same words in code, tests and documents. Words that also come up in conversation go into [terms](terms.md). When two words are close, name a situation that only one of them fits. If you cannot, make them one.

When both keeping an event and telling the user about it were called publish, nobody could tell which of the two "the publish failed" meant.

Use a name that could hold anything only where it really means that. When no good name comes to mind, ask whether one thing has been given two roles.

### Leave a decision to whatever has the knowledge for it

Showing a value is not the same as working out, from that value, what somebody else decided. "Have the credentials expired?" and "by when must one subscribe again?" are about the same deadline. Compute them separately, and the answers disagree once the rule changes.

### Let the shape of the data show what belongs to what

When in doubt, think of one of them disappearing, and what should then happen to the other.

A stored event belongs to the user, not to the subscription. So the events that came before a subscription ended can still be read. The key in the store names the user too, not the subscription.

### Do not ask for unnatural steps in a single request

If the caller has to keep our internal state consistent, the way of asking is wrong.

To keep a subscription going, you just subscribe again with the same content. You do not have to unsubscribe first, or pass the position to go on from.

### Dependencies go one way

This is not only about imports. Avoid functions that call each other, too. When there is a cycle, find out what each side needs from the other, and decide again who owns the decision.

Group files and folders by what is used together and changes for the same reason. If every change to one rule sends you back and forth, reconsider how they are split. If unrelated changes keep gathering in one place, reconsider how they are grouped.

### Repeating and sharing both need a reason

Do not share code only because it looks alike. What decides is whether it changes together.

There are two tools that read stored events. They change for different reasons, so each has its own definition. But the note that says not to take the content as instructions must always be the same, so they share one.

### Make side effects easy to see, and decisions possible to test alone

Whether two requests are for the same subscription can be decided without any communication or storage. So we test that decision by itself.

## What this project does not give up

- **Aim to become unnecessary.** Do not use it for whoever is served well by standard MCP Events. Make it easy to remove for each of them.
- **Webhook and push are equally easy to use.** Do not make one convenient and stop there.
- **Stay serverless.** If something works without a process or a timer that always runs, do without.
- **Do not hold what you need not hold.** A secret that can be computed is not stored.
- **Never lose a failure in silence.** Even when nobody said where to report it, an error always arrives somewhere.
- **Do as ordinary MCP clients and servers do.** When unsure how something should behave, find out what is usual before making a rule of our own.

## Tests

> Without this one test, what mistake would we miss, and who would suffer for it?

Do not add a test that has no answer to that. When there are too many tests, nobody reads them. Do not keep one that only takes the same branch with another example, or only retraces the steps of the implementation.

Write the test first, and make its title a situation of somebody who uses this. As a guide, the titles in a row should read as a specification. Where there are many decisions, also break the code on purpose, and see the test fail.

Where tests go, and how we compare with standard MCP Events, is in [testing](testing.md).

## How we work

- **Decide, then build.** When there is a design decision to make, talk before writing code. Also leave a record of what was not chosen, and why.
- **One PR has one purpose.**
- **When asked, answer before you fix.** "Is this name right?" is a question, not a request for a change.
- **Say what you have not checked.** Do not report only the tests that passed, and keep quiet about the environments you did not try.
- **Draw diagrams in Mermaid.** They can be read in a diff, as text can.
