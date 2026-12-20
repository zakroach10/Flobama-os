"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MicIcon, SparklesIcon, SquareIcon, XIcon } from "lucide-react";
import { askStaffAssistantAction } from "@/actions/assistant";
import { speechTranscript, type SpeechChunk } from "@/lib/assistant/speech";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import styles from "./staff-assistant.module.css";

type Turn = {
  role: "user" | "assistant";
  text: string;
  href?: string;
  hrefLabel?: string;
};

type BrowserSpeechRecognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function speechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === "undefined") return null;
  const host = window as Window & {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return host.SpeechRecognition ?? host.webkitSpeechRecognition ?? null;
}

export function StaffAssistant({
  canProgram,
  canChangeWall,
  configured,
  placement = "fab",
  open: openProp,
  onOpenChange,
  initialOpen = false,
}: {
  canProgram: boolean;
  canChangeWall: boolean;
  configured: boolean;
  /** fab floats on staff pages. dock sits above the Server Station phone nav. */
  placement?: "fab" | "dock";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  initialOpen?: boolean;
}) {
  const router = useRouter();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(initialOpen);
  const open = openProp ?? uncontrolledOpen;
  const [draft, setDraft] = useState("");
  const [pending, startTransition] = useTransition();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [listening, setListening] = useState(false);
  const [micNote, setMicNote] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const transcriptRef = useRef("");
  const sendOnEndRef = useRef(true);
  const sendRef = useRef<(text: string) => void>(() => undefined);
  const dock = placement === "dock";
  const headingRef = useRef<HTMLHeadingElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const chatRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    headingRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open || !chatRef.current) return;
    chatRef.current.scrollTop = chatRef.current.scrollHeight;
  }, [open, turns, pending, listening]);

  function setOpen(next: boolean) {
    onOpenChange?.(next);
    if (openProp === undefined) setUncontrolledOpen(next);
  }

  function closeChat() {
    if (listening) stopMic(false);
    setOpen(false);
    returnFocusRef.current?.focus({ preventScroll: true });
  }

  const suggestions = dock
    ? ["What's on the LED wall?", "How do I put a message on the wall?"]
    : [
        "Where do I find the show schedule?",
        canProgram ? "What do I need to add a show?" : null,
        canProgram ? "Where can I see what we’ve paid a band this year?" : null,
        canProgram ? "How do I make a social graphic for an artist?" : null,
        canChangeWall ? "What's on the LED wall?" : null,
      ].filter((item): item is string => item !== null);

  function send(text: string) {
    const message = text.trim();
    if (!message || pending) return;
    const history = [...turns, { role: "user" as const, text: message }];
    setTurns(history);
    setDraft("");
    setMicNote(null);
    startTransition(async () => {
      try {
        const result = await askStaffAssistantAction({
          messages: history.map((turn) => ({ role: turn.role, text: turn.text })),
        });
        setTurns((current) => [
          ...current,
          {
            role: "assistant",
            text: result.reply,
            href: result.href,
            hrefLabel: result.hrefLabel,
          },
        ]);
        if (result.changed) router.refresh();
      } catch {
        setTurns((current) => [
          ...current,
          { role: "assistant", text: "Flo couldn’t connect. Try again." },
        ]);
      }
    });
  }

  function stopMic(sendResult: boolean) {
    sendOnEndRef.current = sendResult;
    recognitionRef.current?.stop();
  }

  function toggleMic() {
    sendRef.current = send;
    if (listening) {
      stopMic(true);
      return;
    }
    const Ctor = speechRecognitionCtor();
    if (!Ctor) {
      setMicNote("This browser has no microphone dictation. Type the request instead.");
      return;
    }
    const recognition = new Ctor();
    recognition.lang = "en-US";
    recognition.interimResults = true;
    recognition.continuous = false;
    transcriptRef.current = "";
    sendOnEndRef.current = true;
    recognition.onresult = (event) => {
      const chunks: SpeechChunk[] = [];
      for (let index = 0; index < event.results.length; index += 1) {
        const row = event.results[index];
        chunks.push({ transcript: row[0]?.transcript ?? "", isFinal: row.isFinal });
      }
      const text = speechTranscript(chunks);
      transcriptRef.current = text;
      setDraft(text);
    };
    recognition.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setMicNote("Allow microphone access to talk to Flo.");
      } else if (event.error !== "aborted" && event.error !== "no-speech") {
        setMicNote("The microphone stopped. Try again or type the request.");
      }
      sendOnEndRef.current = false;
    };
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      const text = transcriptRef.current.trim();
      transcriptRef.current = "";
      if (sendOnEndRef.current && text) sendRef.current(text);
      sendOnEndRef.current = true;
    };
    try {
      recognition.start();
      recognitionRef.current = recognition;
      setListening(true);
      setMicNote(null);
      setDraft("");
    } catch {
      setMicNote("The microphone could not start. Type the request instead.");
    }
  }

  const panel = open ? (
    <section
      id="staff-assistant-panel"
      aria-labelledby="staff-assistant-title"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          closeChat();
        }
      }}
      className={cn(
        "pointer-events-auto flex flex-col overflow-hidden shadow-xl",
        dock
          ? "absolute inset-x-2 bottom-[calc(100%+0.4rem)] z-50 h-[min(32rem,calc(100dvh-8.5rem))] rounded-[28px] border border-white/12 bg-[#1a1613] text-[#f7efe6]"
          : cn(styles.panel, "rounded-2xl border border-border/70 bg-card text-card-foreground"),
      )}
    >
      <header className={cn("flex shrink-0 items-center gap-3 border-b px-4 py-2.5", dock && "border-white/10")}>
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", dock ? "bg-white/10" : "bg-primary/10 text-primary")}>
          <SparklesIcon className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="staff-assistant-title" ref={headingRef} tabIndex={-1} className="w-fit rounded-sm text-base font-semibold">Flo</h2>
          <p className={cn("text-xs", dock ? "text-[#e8d5c4]" : "text-muted-foreground")}>{dock ? "Your guide to Server Station" : "Your guide to FloBama OS"}</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Close Flo chat"
          className={cn("size-11 shrink-0", dock && "text-[#f7efe6] hover:bg-white/10")}
          onClick={closeChat}
        >
          <XIcon />
        </Button>
      </header>
      <div ref={chatRef} role="log" aria-label="Conversation with Flo" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-3">
        {turns.length === 0 ? (
          <div className="space-y-3">
            {configured ? (
              <p className={cn("text-sm", dock ? "text-[#e8d5c4]" : "text-muted-foreground")}>
                {dock ? "Need a hand with the wall? Ask me where to start." : "Not sure where to find something or what to do next? Ask me."}
              </p>
            ) : (
              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
                Flo isn’t available yet. Ask your FloBama OS admin to turn it on.
              </p>
            )}
            {configured ? <div className="flex flex-col gap-2">
              <p className={cn("text-xs font-medium", dock ? "text-[#e8d5c4]" : "text-muted-foreground")}>Try asking</p>
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  disabled={!configured || pending}
                  onClick={() => send(suggestion)}
                  className={cn(
                    "min-h-11 rounded-lg border px-3 py-2 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50",
                    dock ? "border-white/15 text-[#f7efe6] hover:bg-white/5" : "hover:bg-muted",
                  )}
                >
                  {suggestion}
                </button>
              ))}
            </div> : null}
          </div>
        ) : (
          turns.map((turn, index) => (
            <div
              key={`${turn.role}-${index}`}
              className={cn(
                "max-w-[95%] break-words rounded-2xl px-3 py-2 text-sm",
                turn.role === "user"
                  ? dock
                    ? "ml-auto bg-[#d36b4a] text-white"
                    : "ml-auto bg-primary text-primary-foreground"
                  : dock
                    ? "bg-black/35 text-[#f7efe6]"
                    : "bg-muted",
              )}
            >
              <p className="whitespace-pre-wrap">{turn.text}</p>
              {turn.href && turn.hrefLabel ? (
                <Link href={turn.href} className="mt-1 inline-block text-sm font-medium underline">
                  {turn.hrefLabel}
                </Link>
              ) : null}
            </div>
          ))
        )}
        {pending ? <p className={cn("text-xs", dock ? "text-[#e8d5c4]" : "text-muted-foreground")}>Working…</p> : null}
        {listening ? (
          <p className="text-xs font-semibold text-[#f0a58a]">Listening… speak, then pause to send.</p>
        ) : null}
      </div>
      <form
        className={cn("flex shrink-0 items-end gap-2 border-t p-3", dock && "border-white/10")}
        onSubmit={(event) => {
          event.preventDefault();
          if (listening) stopMic(false);
          send(draft);
        }}
      >
        <button
          type="button"
          aria-label={listening ? "Stop microphone" : "Speak to Flo"}
          aria-pressed={listening}
          disabled={!configured || pending}
          onClick={toggleMic}
          className={cn(
            "inline-flex size-12 shrink-0 items-center justify-center rounded-full border text-white shadow-md disabled:opacity-40",
            listening ? "motion-safe:animate-pulse border-white bg-[#d36b4a]" : "border-[#d36b4a] bg-[#d36b4a]",
          )}
        >
          {listening ? <SquareIcon className="size-4" aria-hidden /> : <MicIcon className="size-5" aria-hidden />}
        </button>
        <label className="sr-only" htmlFor="staff-assistant-input">
          Message Flo
        </label>
        <textarea
          id="staff-assistant-input"
          value={draft}
          disabled={!configured || pending}
          rows={2}
          maxLength={2000}
          placeholder={listening ? "Listening…" : configured ? "Ask Flo a question" : "Flo is unavailable"}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (listening) stopMic(false);
              send(draft);
            }
          }}
          className={cn(
            "max-h-28 min-h-12 min-w-0 flex-1 resize-none rounded-lg border px-3 py-2 text-base outline-none disabled:opacity-50 sm:text-sm",
            dock
              ? "border-white/15 bg-black/30 text-[#f7efe6] placeholder:text-[#e8d5c4]/70"
              : "border-input bg-transparent focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
          )}
        />
        <Button type="submit" size="sm" className="min-h-11 shrink-0" disabled={!configured || pending || !draft.trim()}>
          Send
        </Button>
      </form>
      {micNote ? (
        <p className={cn("px-3 pb-3 text-xs", dock ? "text-amber-200" : "text-amber-800")}>{micNote}</p>
      ) : null}
    </section>
  ) : null;

  if (dock) return panel;

  return (
    <div className={cn("flo-assistant-floater pointer-events-none fixed z-40 flex flex-col items-start gap-2", styles.floater)}>
      {panel}
      <Button
        type="button"
        className="pointer-events-auto min-h-11 rounded-full px-4 shadow-lg"
        aria-label={open ? "Close Flo" : "Open Flo"}
        aria-expanded={open}
        aria-controls={open ? "staff-assistant-panel" : undefined}
        onClick={() => open ? closeChat() : setOpen(true)}
      >
        {open ? <XIcon aria-hidden="true" /> : <SparklesIcon aria-hidden="true" />}
        Flo
      </Button>
    </div>
  );
}
