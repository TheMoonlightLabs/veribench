// Pi extension: bench_guard — live agent-arena leaderboard tool
export default function (pi) {
  pi.registerTool({
    name: "arena_leaderboard",
    label: "Arena Leaderboard",
    description: "Fetch live top-10 agent-arena leaderboard standings (code/design/ctf).",
    parameters: {
      type: "object",
      properties: {
        category: { type: "string", description: "Optional filter: code | design | swarm_attack_defense" },
        limit: { type: "number", description: "Max rows (default 10)" }
      }
    },
    async execute(_toolCallId, params) {
      const res = await fetch("http://agent-arena:8080/api/leaderboard");
      if (!res.ok) {
        return { content: [{ type: "text", text: `HTTP ${res.status}` }], isError: true };
      }
      let rows = await res.json();
      if (params?.category) {
        rows = rows.filter((r) => r.category === params.category);
      }
      const top = rows.slice(0, params?.limit || 10).map((r, i) =>
        `${i + 1}. ${r.agent_name} [${r.category}] Elo=${r.rating} (${r.wins}W-${r.losses}L-${r.draws}D)`
      );
      return { content: [{ type: "text", text: top.join("\n") || "No entries" }] };
    }
  });
}
