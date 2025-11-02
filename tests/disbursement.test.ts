import { describe, it, expect, beforeEach, vi } from "vitest";
import { Cl, ClarityValue, cvToValue } from "@stacks/transactions";

interface Disbursement {
  proposalId: bigint;
  recipient: string;
  amount: bigint;
  status: string;
  timestamp: bigint;
  disbursedAt: bigint | null;
  voterCount: bigint;
  yesVotes: bigint;
}

interface Proposal {
  description: string;
  amount: bigint;
  proposer: string;
  active: boolean;
}

interface Voting {
  yes: bigint;
  no: bigint;
  endBlock: bigint;
}

class DisbursementContractMock {
  state = {
    treasuryNonce: 0n,
    admin: "ST1ADMIN",
    feeRecipient: "ST1FEE",
    disbursements: new Map<bigint, Disbursement>(),
    proposalCache: new Map<bigint, Proposal>(),
    votingCache: new Map<bigint, Voting>(),
  };
  blockHeight = 1000n;
  caller = "ST1CALLER";
  stxTransfers: Array<{ amount: bigint; from: string; to: string }> = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      treasuryNonce: 0n,
      admin: "ST1ADMIN",
      feeRecipient: "ST1FEE",
      disbursements: new Map(),
      proposalCache: new Map(),
      votingCache: new Map(),
    };
    this.blockHeight = 1000n;
    this.caller = "ST1CALLER";
    this.stxTransfers = [];
  }

  getDisbursement(nonce: bigint): Disbursement | null {
    return this.state.disbursements.get(nonce) ?? null;
  }

  getProposal(id: bigint): Proposal | null {
    return this.state.proposalCache.get(id) ?? null;
  }

  getVoting(id: bigint): Voting | null {
    return this.state.votingCache.get(id) ?? null;
  }

  cacheProposal(
    id: bigint,
    description: string,
    amount: bigint,
    proposer: string
  ): boolean {
    this.state.proposalCache.set(id, { description, amount, proposer, active: true });
    return true;
  }

  cacheVoting(id: bigint, yes: bigint, no: bigint, endBlock: bigint): boolean {
    this.state.votingCache.set(id, { yes, no, endBlock });
    return true;
  }

  requestDisbursement(proposalId: bigint, recipient: string): { ok: true; value: bigint } | { ok: false; value: number } {
    const proposal = this.getProposal(proposalId);
    const voting = this.getVoting(proposalId);
    if (!proposal || !voting) return { ok: false, value: 402 };
    if (!proposal.active) return { ok: false, value: 402 };
    if (recipient === this.caller || recipient === "disbursement") return { ok: false, value: 406 };
    const total = voting.yes + voting.no;
    const pct = total > 0n ? (voting.yes * 100n) / total : 0n;
    if (pct < 51n) return { ok: false, value: 403 };
    if (this.blockHeight > voting.endBlock) return { ok: false, value: 407 };

    const nonce = this.state.treasuryNonce;
    this.state.disbursements.set(nonce, {
      proposalId,
      recipient,
      amount: proposal.amount,
      status: "pending",
      timestamp: this.blockHeight,
      disbursedAt: null,
      voterCount: total,
      yesVotes: voting.yes,
    });
    this.state.treasuryNonce += 1n;
    return { ok: true, value: nonce };
  }

  executeDisbursement(nonce: bigint): { ok: true; value: true } | { ok: false; value: number } {
    const d = this.getDisbursement(nonce);
    if (!d || d.status !== "pending") return { ok: false, value: 405 };
    const fee = (d.amount * 500n) / 100000n;
    const net = d.amount - fee;
    if (net <= 0n) return { ok: false, value: 404 };

    this.stxTransfers.push({ amount: fee, from: "disbursement", to: this.state.feeRecipient });
    this.stxTransfers.push({ amount: net, from: "disbursement", to: d.recipient });

    this.state.disbursements.set(nonce, { ...d, status: "executed", disbursedAt: this.blockHeight });
    return { ok: true, value: true };
  }

  cancelDisbursement(nonce: bigint): { ok: true; value: true } | { ok: false; value: number } {
    const d = this.getDisbursement(nonce);
    if (!d || d.status !== "pending") return { ok: false, value: 405 };
    if (this.caller !== this.state.admin && this.caller !== d.recipient) return { ok: false, value: 401 };
    this.state.disbursements.set(nonce, { ...d, status: "cancelled" });
    return { ok: true, value: true };
  }
}

describe("disbursement.clar", () => {
  let contract: DisbursementContractMock;

  beforeEach(() => {
    contract = new DisbursementContractMock();
    contract.reset();
    contract.caller = "ST1ADMIN";
    contract.cacheProposal(1n, "Build School", 1000000n, "ST1PROPOSER");
    contract.cacheVoting(1n, 75n, 25n, 2000n);
  });

  it("requests disbursement successfully", () => {
    contract.caller = "ST1USER";
    const result = contract.requestDisbursement(1n, "ST1SCHOOL");
    expect(result).toEqual({ ok: true, value: 0n });
    const d = contract.getDisbursement(0n);
    expect(d?.status).toBe("pending");
    expect(d?.amount).toBe(1000000n);
  });

  it("executes disbursement with correct fee", () => {
    contract.caller = "ST1USER";
    contract.requestDisbursement(1n, "ST1SCHOOL");
    const exec = contract.executeDisbursement(0n);
    expect(exec).toEqual({ ok: true, value: true });
    expect(contract.stxTransfers).toEqual([
      { amount: 5000n, from: "disbursement", to: "ST1FEE" },
      { amount: 995000n, from: "disbursement", to: "ST1SCHOOL" },
    ]);
  });

  it("rejects low approval", () => {
    contract.cacheVoting(1n, 40n, 60n, 2000n);
    contract.caller = "ST1USER";
    const result = contract.requestDisbursement(1n, "ST1HOSPITAL");
    expect(result).toEqual({ ok: false, value: 403 });
  });

  it("rejects timed-out proposal", () => {
    contract.blockHeight = 3000n;
    contract.caller = "ST1USER";
    const result = contract.requestDisbursement(1n, "ST1ROAD");
    expect(result).toEqual({ ok: false, value: 407 });
  });

  it("admin can cancel any", () => {
    contract.caller = "ST1USER";
    contract.requestDisbursement(1n, "ST1RECIPIENT");
    contract.caller = "ST1ADMIN";
    const cancel = contract.cancelDisbursement(0n);
    expect(cancel).toEqual({ ok: true, value: true });
  });

  it("prevents double execution", () => {
    contract.caller = "ST1USER";
    contract.requestDisbursement(1n, "ST1SCHOOL");
    contract.executeDisbursement(0n);
    const again = contract.executeDisbursement(0n);
    expect(again).toEqual({ ok: false, value: 405 });
  });

  it("rejects invalid recipient", () => {
    contract.caller = "ST1USER";
    const result = contract.requestDisbursement(1n, "ST1USER");
    expect(result).toEqual({ ok: false, value: 406 });
  });
});