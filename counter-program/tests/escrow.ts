import * as anchor from "@anchor-lang/core";
import { Program, BN } from "@anchor-lang/core";
import { assert } from "chai";
import { createHash } from "crypto";
import {
  createMint, createAssociatedTokenAccount, mintTo, getAccount,
} from "@solana/spl-token";
import { CounterProgram } from "../target/types/counter_program";

const { Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL } = anchor.web3;

describe("escrow", () => {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.counterProgram as Program<CounterProgram>;
  const conn = provider.connection;
  const payer = (provider.wallet as anchor.Wallet).payer;

  const customer = Keypair.generate();
  const provider_ = Keypair.generate();
  const stranger = Keypair.generate();
  let mint: anchor.web3.PublicKey;
  let custAta: anchor.web3.PublicKey;
  let provAta: anchor.web3.PublicKey;
  let nextId = 1;

  const sha = (s: string) => Array.from(createHash("sha256").update(s).digest());
  const now = () => Math.floor(Date.now() / 1000);

  const pdas = (id: number) => {
    const [job] = PublicKey.findProgramAddressSync(
      [Buffer.from("job"), customer.publicKey.toBuffer(), new BN(id).toArrayLike(Buffer, "le", 8)],
      program.programId);
    const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"), job.toBuffer()], program.programId);
    return { job, vault };
  };

  const create = async (deadlineOffset = 3600, code = "4827") => {
    const id = nextId++;
    await program.methods
      .createJob(new BN(id), provider_.publicKey, mint, new BN(50_000_000), sha(code), new BN(now() + deadlineOffset))
      .accounts({ customer: customer.publicKey } as any)
      .signers([customer]).rpc();
    return { id, ...pdas(id) };
  };
  const fund = (j: { job: anchor.web3.PublicKey; vault: anchor.web3.PublicKey }, signer = customer) =>
    program.methods.fundJob().accounts({
      customer: signer.publicKey, job: j.job, mint, customerToken: custAta, vault: j.vault,
    } as any).signers([signer]).rpc();
  const release = (j: { job: anchor.web3.PublicKey; vault: anchor.web3.PublicKey }, code: string, signer = provider_) =>
    program.methods.release(code).accounts({
      provider: signer.publicKey, job: j.job, mint, vault: j.vault, providerToken: provAta,
    } as any).signers([signer]).rpc();
  const refund = (j: { job: anchor.web3.PublicKey; vault: anchor.web3.PublicKey }) =>
    program.methods.refund().accounts({
      customer: customer.publicKey, job: j.job, mint, vault: j.vault, customerToken: custAta,
    } as any).signers([customer]).rpc();

  const fails = async (p: Promise<unknown>, msg: string) => {
    try { await p; } catch (e) { assert.include(String(e), msg); return; }
    assert.fail(`expected failure: ${msg}`);
  };

  before(async () => {
    for (const k of [customer, provider_, stranger]) {
      const sig = await conn.requestAirdrop(k.publicKey, 2 * LAMPORTS_PER_SOL);
      await conn.confirmTransaction(sig, "confirmed");
    }
    mint = await createMint(conn, payer, payer.publicKey, null, 6);
    custAta = await createAssociatedTokenAccount(conn, payer, mint, customer.publicKey);
    provAta = await createAssociatedTokenAccount(conn, payer, mint, provider_.publicKey);
    await mintTo(conn, payer, mint, custAta, payer, 1_000_000_000);
  });

  it("happy path: create, fund, release with the right code", async () => {
    const j = await create();
    await fund(j);
    assert.equal(Number((await getAccount(conn, j.vault)).amount), 50_000_000);
    await release(j, "4827");
    assert.equal(Number((await getAccount(conn, provAta)).amount), 50_000_000);
    assert.isNull(await conn.getAccountInfo(j.vault), "vault closed");
    assert.deepEqual((await program.account.job.fetch(j.job)).status, { released: {} });
  });

  it("rejects a wrong code", async () => {
    const j = await create(); await fund(j);
    await fails(release(j, "0000"), "WrongCode");
  });

  it("rejects release by someone other than the provider", async () => {
    const j = await create(); await fund(j);
    await fails(release(j, "4827", stranger), "NotProvider");
  });

  it("rejects a double release", async () => {
    const j = await create(); await fund(j);
    await release(j, "4827");
    await fails(release(j, "4827"), "");
  });

  it("rejects funding twice", async () => {
    const j = await create(); await fund(j);
    await fails(fund(j), "");
  });

  it("rejects release before funding", async () => {
    const j = await create();
    await fails(release(j, "4827"), "");
  });

  it("cancel works only while Created", async () => {
    const a = await create();
    await program.methods.cancel().accounts({ customer: customer.publicKey, job: a.job } as any)
      .signers([customer]).rpc();
    assert.deepEqual((await program.account.job.fetch(a.job)).status, { cancelled: {} });
    const b = await create(); await fund(b);
    await fails(
      program.methods.cancel().accounts({ customer: customer.publicKey, job: b.job } as any).signers([customer]).rpc(),
      "WrongStatus");
  });

  it("rejects refund before the deadline", async () => {
    const j = await create(3600); await fund(j);
    await fails(refund(j), "TooEarly");
  });

  it("refunds the customer after the deadline", async () => {
    const j = await create(3); await fund(j);
    const before = Number((await getAccount(conn, custAta)).amount);
    await new Promise((r) => setTimeout(r, 6000));
    await refund(j);
    assert.equal(Number((await getAccount(conn, custAta)).amount), before + 50_000_000);
    assert.deepEqual((await program.account.job.fetch(j.job)).status, { refunded: {} });
  });

  it("rejects an amount of zero", async () => {
    await fails(
      program.methods.createJob(new BN(999), provider_.publicKey, mint, new BN(0), sha("1"), new BN(now() + 60))
        .accounts({ customer: customer.publicKey } as any).signers([customer]).rpc(),
      "InvalidAmount");
  });
});
