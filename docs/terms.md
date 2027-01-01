# Terms

English | [日本語](terms-ja.md)

> The Japanese version is the original. Where the two differ, it decides.

Only words that also come up when talking with people who do not know the code. Code, tests and documents use them in this sense too.

> "That **message** just now failed. But the **subscription** goes on, so the next **event** will come."

The names of the parts are explained in [architecture](architecture.md). Poll, push and webhook mean what the specification of MCP Events says.

| Term | Meaning | Easy to get wrong |
| --- | --- | --- |
| principal, or user | The person who receives the events. The server decides who that is, from credentials it has verified | Not always the OAuth client ID. Many people can share one |
| event type | A kind of event, such as `todo.created` | Not something that happened. A list shows only the types |
| event | One thing that really happened | It belongs to the user, not to the subscription. When a subscription ends, the events that came stay |
| subscription | Who receives which type, where, and under which conditions | Not a connection. When that drops and is made again, it is still the same subscription |
| reference | The claim ticket for a stored event. With it, one reads the event | It does not contain the event. Having one is not enough to read somebody else's |
| inbox | Where events are kept, to be read with a reference | Not the store, which is where an inbox puts its contents. Nor something that only passes on what arrives, which is a router |
| destination | Which agent of the same user, and which conversation of it, is told. The application decides it from the request, as a string | It does not say who: the principal does. Another destination of the same user can still read their events |
| connector | Gets messages to one destination. Created once the destination is known | It does not decide what to tell, and holds neither subscriptions nor events |
| notify | To tell the user of a reference, by sending a message | Not the same as storing. When it fails, the event stays stored |
| gap | Events in the middle of a subscription may never have arrived | Not the end of the subscription: later events still come. Perhaps nothing was missed at all |
