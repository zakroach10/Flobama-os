"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { generatePublicCopyAction } from "@/actions/public-copy";
import { EventSocialImage } from "@/components/events/event-social-image";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { buildFacebookCopy, resolveFacebookTimeZone, type FacebookCopyField, type FacebookCopyInput } from "@/lib/events/facebook-copy";

export function FacebookCopyPanel({
  source,
  artistIds = [],
}: {
  source: FacebookCopyInput;
  artistIds?: string[];
}) {
  const timeZone = resolveFacebookTimeZone(source.timeZone);
  const [title, setTitle] = useState(source.title?.trim() ?? "");
  const [description, setDescription] = useState(source.publicDescription?.trim() ?? "");
  const [mode, setMode] = useState<"template" | "ai">("template");
  const [notice, setNotice] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const userEdited = useRef(false);
  const generatedFrom = useRef<string | null>(null);
  const fingerprint = publicFingerprint(source);

  useEffect(() => {
    if (mode === "ai" || userEdited.current) return;
    setTitle(source.title?.trim() ?? "");
    setDescription(source.publicDescription?.trim() ?? "");
  }, [source.title, source.publicDescription, mode]);

  useEffect(() => {
    if (!source.title?.trim() && !source.publicDescription?.trim()) return;
    void writeCopy(false);
    // Saved events should arrive with AI copy. Typing into a blank form should not call the model on each change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const live = buildFacebookCopy({
    ...source,
    title,
    publicDescription: description,
  });
  const stale = mode === "ai" && generatedFrom.current !== null && generatedFrom.current !== fingerprint;

  async function writeCopy(replaceEdits: boolean) {
    setGenerating(true);
    setAttempted(true);
    const result = await generatePublicCopyAction(source);
    setGenerating(false);
    if (!result.ok) {
      setNotice(result.message);
      return;
    }
    if (!replaceEdits && userEdited.current) {
      setNotice("AI copy is ready. Regenerate to replace what you edited.");
      return;
    }
    userEdited.current = false;
    generatedFrom.current = publicFingerprint(source);
    setMode("ai");
    setTitle(result.title);
    setDescription(result.description);
    setNotice(null);
  }

  function editTitle(value: string) {
    userEdited.current = true;
    setTitle(value);
  }

  function editDescription(value: string) {
    userEdited.current = true;
    setDescription(value);
  }

  async function copy(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(id);
      toast.success("Copied");
    } catch {
      toast.error("Could not copy. Select the text and copy it manually.");
    }
  }

  return (
    <section className="space-y-4 rounded-xl border bg-card p-5">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Facebook</h2>
        <p className="text-sm text-muted-foreground">
          Ready-to-paste copy for a Facebook post or a Facebook Event. Times use {timeZone}. The title and
          description are written from the public title, description, schedule, location, hosts, tickets, and price.
          Internal notes are not included. Edit the text before you copy it.
        </p>
      </div>

      <div className="space-y-3">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="paste-title">Public title</Label>
            <p className="text-xs text-muted-foreground">{mode === "ai" ? "AI draft" : "Template text"}</p>
          </div>
          <Textarea id="paste-title" className="min-h-16" value={title} onChange={(event) => editTitle(event.target.value)} />
          <Button type="button" variant="outline" disabled={!title.trim()} onClick={() => void copy("title", title.trim())}>
            {copied === "title" ? "Copied" : "Copy title"}
          </Button>
        </div>
        <div className="space-y-2">
          <Label htmlFor="paste-description">Public description</Label>
          <Textarea
            id="paste-description"
            className="min-h-28"
            value={description}
            onChange={(event) => editDescription(event.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            disabled={!description.trim()}
            onClick={() => void copy("description", description.trim())}
          >
            {copied === "description" ? "Copied" : "Copy description"}
          </Button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Button type="button" disabled={generating} onClick={() => void writeCopy(true)}>
            {generating ? "Writing…" : attempted ? "Regenerate" : "Write with AI"}
          </Button>
          {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
        </div>
        {stale ? (
          <p className="text-sm text-muted-foreground">
            Event details changed. Regenerate to refresh the AI title and description. The schedule lines below already
            use the current details.
          </p>
        ) : null}
      </div>

      <Tabs defaultValue="post">
        <TabsList className="h-auto min-h-11">
          <TabsTrigger value="post" className="min-h-11 px-3">
            Facebook post
          </TabsTrigger>
          <TabsTrigger value="event" className="min-h-11 px-3">
            Facebook Event
          </TabsTrigger>
        </TabsList>
        <TabsContent value="post" className="space-y-3 pt-3">
          <CopyAllButton copied={copied === "post:all"} disabled={!live.post} onCopy={() => void copy("post:all", live.post)} />
          <FieldList fields={live.postFields} prefix="post" copied={copied} onCopy={copy} />
        </TabsContent>
        <TabsContent value="event" className="space-y-3 pt-3">
          <CopyAllButton
            copied={copied === "event:all"}
            disabled={!live.eventSetup}
            onCopy={() => void copy("event:all", live.eventSetup)}
          />
          <FieldList fields={live.eventFields} prefix="event" copied={copied} onCopy={copy} />
        </TabsContent>
      </Tabs>

      <EventSocialImage artistIds={artistIds} title={title.trim()} source={source} />
    </section>
  );
}

function publicFingerprint(source: FacebookCopyInput) {
  return JSON.stringify({
    title: source.title ?? "",
    publicDescription: source.publicDescription ?? "",
    startsAt: source.startsAt ?? "",
    endsAt: source.endsAt ?? "",
    startDate: source.startDate ?? "",
    startTime: source.startTime ?? "",
    endDate: source.endDate ?? "",
    endTime: source.endTime ?? "",
    timeZone: source.timeZone ?? "",
    locationLabel: source.locationLabel ?? "",
    venueName: source.venueName ?? "",
    hosts: source.hosts ?? [],
    ticketUrl: source.ticketUrl ?? "",
    coverLabel: source.coverLabel ?? "",
    isTicketed: source.isTicketed ?? false,
    eventType: source.eventType ?? "",
  });
}

function CopyAllButton({
  copied,
  disabled,
  onCopy,
}: {
  copied: boolean;
  disabled: boolean;
  onCopy: () => void;
}) {
  return (
    <Button type="button" disabled={disabled} onClick={onCopy}>
      {copied ? "Copied" : "Copy all"}
    </Button>
  );
}

function FieldList({
  fields,
  prefix,
  copied,
  onCopy,
}: {
  fields: FacebookCopyField[];
  prefix: string;
  copied: string | null;
  onCopy: (id: string, value: string) => void;
}) {
  if (fields.length === 0) {
    return <p className="text-sm text-muted-foreground">Add public event details to generate copy.</p>;
  }

  return (
    <ul className="space-y-3">
      {fields.map((item) => {
        const id = `${prefix}:${item.key}`;
        return (
          <li key={id} className="space-y-2 rounded-lg border bg-background p-3">
            <p className="text-sm font-medium">{item.label}</p>
            <p className="text-sm whitespace-pre-wrap text-muted-foreground">{item.value}</p>
            <Button type="button" variant="outline" onClick={() => void onCopy(id, item.value)}>
              {copied === id ? "Copied" : `Copy ${item.label}`}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
