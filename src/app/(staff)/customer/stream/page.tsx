import { inspectGuestStageStream, muxEnvFromProcess, type GuestStageConnection } from "@/lib/customer/stream";
import { requireStaffMenu } from "@/lib/auth/require-menu";

export const dynamic = "force-dynamic";

const CONNECTION: Record<GuestStageConnection, { title: string; description: string }> = {
  not_configured: { title: "Not connected", description: "Add a FloBama stage stream in Mux before the guest app can go live." },
  test_preview: { title: "Test video", description: "This is a sample feed, not the FloBama stage." },
  idle: { title: "Connected · not on air", description: "Mux is configured. Start your approved show in Ecamm when you’re ready." },
  disabled: { title: "Disabled in Mux", description: "Guests remain offline until this stage stream is re-enabled in Mux." },
  live: { title: "Live in the guest app", description: "Mux is receiving the stage program. Guests can watch in the Live tab." },
  unavailable: { title: "Couldn’t reach Mux", description: "Check your Mux credentials and live stream ID, then refresh. The guest player stays offline." },
  playback_not_public: { title: "No public live playback", description: "The playback ID must be public and belong to this stage stream. The guest player stays offline." },
};

function Flag({ on, label, optional = false }: { on: boolean; label: string; optional?: boolean }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
      <span>{label}</span>
      <span className={on ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>{on ? "Set" : optional ? "Not set (optional)" : "Missing"}</span>
    </li>
  );
}

export default async function CustomerStreamPage() {
  await requireStaffMenu("customer");
  const env = muxEnvFromProcess();
  const { connection } = await inspectGuestStageStream(env);
  const status = CONNECTION[connection];
  return (
    <div className="space-y-5">
      <section className="rounded-xl border bg-card p-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Guest stage stream</p>
        <h2 className="mt-1 text-xl font-semibold">{status.title}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{status.description}</p>
      </section>
      <section className="space-y-3 rounded-xl border bg-card p-5">
        <h2 className="text-lg font-semibold">Connect Ecamm</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
          <li>Create a dedicated stage live stream in Mux. Make the <strong>live playback</strong> public. Don’t assign public playback to new recordings if you want the guest app to show live video only.</li>
          <li>In Ecamm, add a separate Custom RTMP destination called FloBama App. Use <code className="break-all text-foreground">rtmps://global-live.mux.com:443/app</code> and paste the stream key from Mux into Ecamm only.</li>
          <li>Add the Mux API credentials and live stream ID to the server settings. Never put the stream key or API secret in the guest app or chat.</li>
          <li>When the booth is idle, test with a slate and check the guest app on cellular. Confirm it goes back offline after stopping the test.</li>
        </ol>
        <p className="text-sm text-muted-foreground">Only the Ecamm show program should go to this destination. Room Cam and individual camera feeds stay private.</p>
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Connection checklist</h2>
        <ul className="space-y-2">
          <Flag on={Boolean(env.tokenId)} label="Mux API token ID" />
          <Flag on={Boolean(env.tokenSecret)} label="Mux API token secret" />
          <Flag on={Boolean(env.liveStreamId)} label="Mux stage live stream ID" />
          <Flag on={Boolean(env.playbackId)} label="Specific public playback ID" optional />
          <Flag on={Boolean(env.webhookSecret)} label="Replay import connection" optional />
        </ul>
      </section>
    </div>
  );
}
