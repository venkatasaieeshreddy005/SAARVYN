import { Link } from "@/lib/router.jsx";
import { useRef, useState } from "react";
import { sse } from "@/lib/api.js";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { Button, Chip, IconButton, Ph, Textarea, cx } from "../ui/primitives.jsx";
/** AI chat drawer (08 §Chat): streaming answers, tool use shown, citations, suggested questions, feedback. Read only. */
export function ChatPanel() {
  const meta = useApi("/ai/chat/meta");
  const [msgs, setMsgs] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const session = useRef(undefined);
  const end = useRef(null);
  const ask = async (text) => {
    if (!text.trim() || busy) return;
    setInput("");
    setBusy(true);
    setMsgs((m) => [...m, { role: "user", text }, { role: "assistant", text: "", tools: [] }]);
    const patch = (fn) => setMsgs((all) => all.map((m, i) => (i === all.length - 1 ? fn(m) : m)));
    try {
      for await (const ev of sse("/ai/chat", { message: text, sessionId: session.current })) {
        if (ev.event === "session") session.current = String(ev.data.sessionId);
        else if (ev.event === "delta") patch((m) => ({ ...m, text: m.text + String(ev.data.text ?? "") }));
        else if (ev.event === "tool")
          patch((m) => ({ ...m, tools: [...(m.tools ?? []), String(ev.data.label ?? ev.data.name)] }));
        else if (ev.event === "done")
          patch((m) => ({
            ...m,
            citations: ev.data.citations ?? [],
            links: ev.data.links ?? [],
            unavailable: !!ev.data.unavailable,
            refused: !!ev.data.refused,
          }));
        end.current?.scrollIntoView({ block: "end" });
      }
    } catch (e) {
      patch((m) => ({ ...m, text: e.message, unavailable: true }));
    } finally {
      setBusy(false);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    void ask(input);
  };
  return (
    <div className="flex h-full flex-col gap-4">
      <p className="caption-2 text-muted">{meta.data?.notice ?? "Read only. Answers come from your permitted data."}</p>
      {meta.data && !meta.data.configured ? (
        <Chip tone="warning">The language model is not configured. Answers use built in summaries.</Chip>
      ) : null}
      <div className="flex flex-1 flex-col gap-3 overflow-auto" aria-live="polite">
        {!msgs.length ? (
          <div className="flex flex-col gap-2">
            <p className="body-5">Suggested questions</p>
            {(meta.data?.suggestions ?? []).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => ask(s)}
                className="press rounded-lg border border-border px-3 py-2 text-left body-6 hover:bg-surface-hover"
              >
                {s}
              </button>
            ))}
          </div>
        ) : null}
        {msgs.map((m, i) => (
          <div
            key={i}
            className={cx(
              "flex flex-col gap-2 rounded-xl p-3",
              m.role === "user" ? "self-end bg-surface-hover" : "border border-border",
            )}
          >
            {m.tools?.length ? (
              <div className="flex flex-wrap gap-1">
                {m.tools.map((t, j) => (
                  <Chip key={j} tone="ai" icon={<Ph.Database size={12} />}>
                    {t}
                  </Chip>
                ))}
              </div>
            ) : null}
            <p className="whitespace-pre-wrap body-6">{m.text || (busy && i === msgs.length - 1 ? "Thinking" : "")}</p>
            {m.citations?.length ? (
              <ul className="flex flex-wrap gap-1">
                {m.citations.map((c, j) => (
                  <li key={j}>
                    {c.href ? (
                      <Link href={c.href} className="caption-4 underline">
                        {c.label ?? c.id}
                      </Link>
                    ) : (
                      <span className="caption-4 text-muted">{c.label ?? c.id ?? c.kind}</span>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
            {m.links?.length ? (
              <div className="flex flex-wrap gap-2">
                {m.links.map((l) => (
                  <Link key={l.href} href={l.href} className="caption-4 underline">
                    {l.label}
                  </Link>
                ))}
              </div>
            ) : null}
            {m.role === "assistant" && m.text && !busy && session.current && m.feedback === undefined ? (
              <div className="flex items-center gap-1">
                <span className="caption-5 text-muted">Was this useful?</span>
                {[true, false].map((useful) => (
                  <IconButton
                    key={String(useful)}
                    size={32}
                    label={useful ? "Useful" : "Not useful"}
                    onClick={() => {
                      void api("/ai/chat/feedback", {
                        body: { sessionId: session.current, messageIndex: i, useful },
                      }).catch(() => undefined);
                      setMsgs((all) => all.map((x, k) => (k === i ? { ...x, feedback: useful } : x)));
                    }}
                  >
                    {useful ? <Ph.ThumbsUp size={16} /> : <Ph.ThumbsDown size={16} />}
                  </IconButton>
                ))}
              </div>
            ) : null}
          </div>
        ))}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="flex items-end gap-2">
        <label htmlFor="chat-input" className="sr-only">
          Ask a question
        </label>
        <Textarea
          id="chat-input"
          rows={2}
          value={input}
          maxLength={2000}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask(input);
            }
          }}
          placeholder="Ask about your operations"
        />
        <Button
          type="submit"
          loading={busy}
          disabled={!input.trim()}
          disabledReason="Type a question"
          icon={<Ph.PaperPlaneRight size={16} />}
        >
          Send
        </Button>
      </form>
    </div>
  );
}
