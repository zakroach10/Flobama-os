type CandidateStats = {
  type?: string;
  candidateType?: string;
  address?: string | null;
  ip?: string | null;
  port?: number;
  protocol?: string;
  relayProtocol?: string;
};

// Only stats for an actual relay already contained in the outgoing offer count.
// In particular, candidate.protocol describes the peer-facing leg, not the
// UDP/TLS connection between the browser and its TURN server.
export function readyRelayTransports(sdp: string, stats: Iterable<CandidateStats>): Set<string> {
  const present = new Set<string>();
  for (const line of sdp.split(/\r?\n/)) {
    if (!line.startsWith("a=candidate:")) continue;
    const parts = line.split(/\s+/);
    if (parts[6] !== "typ" || parts[7] !== "relay") continue;
    present.add(JSON.stringify([parts[4], Number(parts[5]), parts[2]?.toLowerCase()]));
  }
  const result = new Set<string>();
  for (const candidate of stats) {
    const address = candidate.address ?? candidate.ip;
    if (candidate.type !== "local-candidate" || candidate.candidateType !== "relay" ||
        !address || !candidate.protocol || !candidate.relayProtocol) continue;
    if (present.has(JSON.stringify([address,candidate.port,candidate.protocol.toLowerCase()]))) {
      result.add(candidate.relayProtocol.toLowerCase());
    }
  }
  return result;
}
