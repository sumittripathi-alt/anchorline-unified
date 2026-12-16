import { runGolden } from "@/lib/golden";
import { PageHead, Card, Chip } from "@/components/ui";

export const dynamic = "force-dynamic";

export default function SelfTest() {
  const results = runGolden();
  const passed = results.filter((r) => r.pass).length;
  return (
    <div className="space-y-5">
      <PageHead title="Self-test" sub="The rules golden set (§11.1) runs live on every page load against the deployed code — the same checks the unit tests run. No network, no database, no AI." right={<Chip tone={passed === results.length ? "good" : "bad"} className="px-3 py-1.5 text-[14px]">{passed} / {results.length} pass</Chip>} />
      <Card>
        <table className="tbl-plain">
          <thead><tr><th>ID</th><th>Check</th><th>Result</th><th>Expected</th><th>Got</th></tr></thead>
          <tbody>
            {results.map((r) => (
              <tr key={r.id}>
                <td className="font-medium">{r.id}</td>
                <td>{r.name}</td>
                <td><Chip tone={r.pass ? "good" : "bad"}>{r.pass ? "pass" : "FAIL"}</Chip></td>
                <td className="max-w-[220px] break-words font-mono text-[11px] text-muted">{r.expected}</td>
                <td className="max-w-[220px] break-words font-mono text-[11px]">{r.got}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-[12px] text-muted">Email (E-01…E-12) and rule tests with mocked AI live in <code>tests/</code> (Vitest). Live email behaviour is exercised by <code>scripts/grader-rehearsal.ts</code> on the Practice book.</p>
      </Card>
    </div>
  );
}
