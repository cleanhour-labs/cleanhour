import type { Metadata } from "next";
import { PageTitle, Panel, TextLink } from "@/components/ui";
import { EnodeMark } from "@/components/enode-mark";

export const metadata: Metadata = { title: "Connect a meter" };

// Shown automatically once DEYE_SHARE_ACCOUNT is set in the deployment (a dedicated Cleanhour Deye account).
const share = () => process.env.DEYE_SHARE_ACCOUNT?.trim() || null;

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 text-[14px] leading-6">
      <span className="step-dot num mt-0.5 shrink-0">{n}</span>
      <span className="text-ink-2">{children}</span>
    </li>
  );
}

export default function DocsPage() {
  const account = share();
  return (
    <>
      <PageTitle title="Connect a meter" sub="How a plant's readings reach Cleanhour, and how much each kind can be trusted." />

      <Panel title="Three kinds of meter data" className="enter">
        <dl className="grid gap-4 text-[14px] sm:grid-cols-3">
          <div>
            <dt className="text-green">Vendor-verified</dt>
            <dd className="mt-1 text-ink-2">We read the numbers ourselves from the inverter maker&apos;s cloud (Deye today). The owner can&apos;t edit them. Mainnet buyers accept only this.</dd>
          </div>
          <div>
            <dt className="text-coral-text">Self-reported</dt>
            <dd className="mt-1 text-ink-2">The owner&apos;s own meter or script sends them. The issuer still refuses anything the weather and the plant&apos;s size make impossible, but a believable lie can pass. Test network only.</dd>
          </div>
          <div>
            <dt className="text-muted">Simulated</dt>
            <dd className="mt-1 text-ink-2">Real weather at the plant&apos;s area times its size. For trying the market. Test network only.</dd>
          </div>
        </dl>
        <p className="mt-4 text-[12px] text-muted">Every certificate is a demo attestation, not an accredited registry certificate. Real registries also audit meters on site.</p>
      </Panel>

      <section id="deye" className="mt-4 scroll-mt-24">
        <Panel title="Deye inverter (vendor-verified)">
          <ol className="grid gap-3">
            <Step n={1}>Your inverter reports to Deye Cloud (you can see your station in the Deye Cloud app or website).</Step>
            <Step n={2}>
              In Deye Cloud, open your station and share it with Cleanhour&apos;s account as a viewer (read-only):{" "}
              {account ? <span className="num rounded-[6px] bg-paper px-1.5 py-0.5 text-ink">{account}</span> : <span className="text-coral-text">our shared account is being set up; check back soon</span>}. We can then read its output, nothing else: no control, no settings.
            </Step>
            <Step n={3}>Copy your station id: the number Deye Cloud shows for the station.</Step>
            <Step n={4}>
              On <TextLink href="/seller/new">Add your plant</TextLink>, choose &quot;My Deye inverter&quot; and enter the station id. Every hour we read the inverter&apos;s generation for the hour that ended and post it to your plant&apos;s meter topic on Hedera.
            </Step>
          </ol>
          <p className="mt-4 text-[12px] text-muted">Only your plant&apos;s area is published, rounded to 2 decimals. Stop sharing in Deye Cloud any time; your plant then stops producing readings.</p>
        </Panel>
      </section>

      <section id="push" className="mt-4 scroll-mt-24">
        <Panel title="Any meter that can send a number (self-reported, test network)">
          <ol className="grid gap-3">
            <Step n={1}>Add your plant with &quot;My meter sends readings&quot;. Its page shows a private token once: save it.</Step>
            <Step n={2}>
              After each UTC hour ends, send that hour&apos;s energy: <span className="num text-[12px]">POST /api/meter/&lt;plant&gt;</span> with <span className="num text-[12px]">{`{"hour":"2026-12-05T10Z","kWh":2.4}`}</span> and the token as a bearer token. One value per hour; a second one is refused.
            </Step>
            <Step n={3}>Home Assistant, a Shelly or a short script on a Raspberry Pi can all do this.</Step>
          </ol>
        </Panel>
      </section>

      <section id="enode" className="mt-4 scroll-mt-24">
        <Panel title="Connect your inverter with Enode (coming soon)">
          <div className="flex flex-wrap items-center gap-4">
            <EnodeMark className="h-6 text-ink" />
            <p className="max-w-[60ch] text-[14px] text-ink-2">One sign-in screen for most inverter brands (SolarEdge, Huawei, Fronius, SMA and more), with no account sharing: you approve read-only access and we read hourly production. We are waiting for developer access.</p>
          </div>
        </Panel>
      </section>
    </>
  );
}
