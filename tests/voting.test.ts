import { describe, it, expect, beforeEach } from "vitest";

const ERR_NOT_AUTHORIZED = 401;
const ERR_ALREADY_VOTED = 405;
const ERR_VOTING_NOT_OPEN = 501;
const ERR_VOTING_ENDED = 502;
const ERR_INVALID_PROPOSAL_ID = 406;
const ERR_INSUFFICIENT_BALANCE = 503;
const ERR_DELEGATION_NOT_FOUND = 504;
const ERR_DELEGATE_TO_SELF = 505;
const ERR_INVALID_DELEGATE = 506;
const ERR_QUORUM_NOT_MET = 507;
const ERR_INVALID_VOTING_POWER = 508;
const ERR_DELEGATION_PENDING = 509;
const ERR_INVALID_THRESHOLD = 510;

interface Proposal {
  description: string;
  amount: number;
  endBlock: number;
  status: string;
  totalVotes: number;
  yesVotes: number;
  noVotes: number;
  quorumMet: boolean;
}

interface Vote {
  votedYes: boolean;
  power: number;
  timestamp: number;
}

interface Delegation {
  delegate: string;
  power: number;
  timestamp: number;
  active: boolean;
}

interface VotingPower {
  direct: number;
  delegated: number;
  total: number;
}

interface ProposalPower {
  totalPower: number;
  yesPower: number;
  noPower: number;
}

interface Result<T> {
  ok: boolean;
  value: T;
}

class VotingMock {
  state: {
    admin: string | null;
    votingDuration: number;
    quorumThreshold: number;
    approvalThreshold: number;
    delegationFee: number;
    maxDelegations: number;
    nextProposalId: number;
    proposals: Map<number, Proposal>;
    votes: Map<string, Vote>;
    delegations: Map<string, Delegation>;
    votingPowers: Map<string, VotingPower>;
    proposalPowers: Map<number, ProposalPower>;
    blockHeight: number;
  } = {
    admin: null,
    votingDuration: 0,
    quorumThreshold: 50,
    approvalThreshold: 50,
    delegationFee: 10,
    maxDelegations: 5,
    nextProposalId: 0,
    proposals: new Map(),
    votes: new Map(),
    delegations: new Map(),
    votingPowers: new Map(),
    proposalPowers: new Map(),
    blockHeight: 0,
  };
  caller: string = "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM";
  stxTransfers: Array<{ amount: number; from: string; to: string }> = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      admin: null,
      votingDuration: 0,
      quorumThreshold: 50,
      approvalThreshold: 50,
      delegationFee: 10,
      maxDelegations: 5,
      nextProposalId: 0,
      proposals: new Map(),
      votes: new Map(),
      delegations: new Map(),
      votingPowers: new Map(),
      proposalPowers: new Map(),
      blockHeight: 0,
    };
    this.caller = "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM";
    this.stxTransfers = [];
  }

  incrementBlock() {
    this.state.blockHeight++;
  }

  initialize(duration: number, quorum: number, approval: number, fee: number, maxDel: number): Result<boolean> {
    if (this.state.votingDuration !== 0) return { ok: false, value: false };
    if (quorum < 1 || quorum > 100 || approval < 1 || approval > 100) return { ok: false, value: ERR_INVALID_THRESHOLD };
    this.state.admin = this.caller;
    this.state.votingDuration = duration;
    this.state.quorumThreshold = quorum;
    this.state.approvalThreshold = approval;
    this.state.delegationFee = fee;
    this.state.maxDelegations = maxDel;
    return { ok: true, value: true };
  }

  createProposal(description: string, amount: number): Result<number> {
    if (description.length === 0 || amount <= 0) return { ok: false, value: ERR_INVALID_PROPOSAL_ID };
    const id = this.state.nextProposalId++;
    const endBlock = this.state.blockHeight + this.state.votingDuration;
    const proposal: Proposal = {
      description,
      amount,
      endBlock,
      status: "open",
      totalVotes: 0,
      yesVotes: 0,
      noVotes: 0,
      quorumMet: false,
    };
    this.state.proposals.set(id, proposal);
    this.state.proposalPowers.set(id, { totalPower: 0, yesPower: 0, noPower: 0 });
    return { ok: true, value: id };
  }

  vote(proposalId: number, yes: boolean, power: number): Result<boolean> {
    const proposal = this.state.proposals.get(proposalId);
    if (!proposal) return { ok: false, value: ERR_INVALID_PROPOSAL_ID };
    if (this.state.blockHeight >= proposal.endBlock) return { ok: false, value: ERR_VOTING_ENDED };
    if (proposal.status !== "open") return { ok: false, value: ERR_VOTING_NOT_OPEN };
    const voteKey = `${proposalId}-${this.caller}`;
    if (this.state.votes.has(voteKey)) return { ok: false, value: ERR_ALREADY_VOTED };
    const vp = this.state.votingPowers.get(this.caller) || { direct: 0, delegated: 0, total: 0 };
    if (vp.total < power) return { ok: false, value: ERR_INSUFFICIENT_BALANCE };
    vp.direct += power;
    vp.total += power;
    this.state.votingPowers.set(this.caller, vp);
    this.state.votes.set(voteKey, { votedYes: yes, power, timestamp: this.state.blockHeight });
    const pp = this.state.proposalPowers.get(proposalId)!;
    pp.totalPower += power;
    if (yes) {
      pp.yesPower += power;
      proposal.yesVotes++;
    } else {
      pp.noPower += power;
      proposal.noVotes++;
    }
    proposal.totalVotes++;
    return { ok: true, value: true };
  }

  delegate(proposalId: number, to: string): Result<boolean> {
    const proposal = this.state.proposals.get(proposalId);
    if (!proposal) return { ok: false, value: ERR_INVALID_PROPOSAL_ID };
    if (this.state.blockHeight >= proposal.endBlock || proposal.status !== "open") {
      return { ok: false, value: this.state.blockHeight >= proposal.endBlock ? ERR_VOTING_ENDED : ERR_VOTING_NOT_OPEN };
    }
    if (this.caller === to) return { ok: false, value: ERR_DELEGATE_TO_SELF };
    const delKey = `${this.caller}-${proposalId}`;
    if (this.state.delegations.has(delKey)) return { ok: false, value: ERR_DELEGATION_PENDING };
    const vp = this.state.votingPowers.get(this.caller) || { direct: 0, delegated: 0, total: 0 };
    const power = vp.total;
    if (power === 0) return { ok: false, value: ERR_INVALID_VOTING_POWER };
    this.stxTransfers.push({ amount: this.state.delegationFee, from: this.caller, to });
    vp.direct -= power;
    vp.total -= power;
    this.state.votingPowers.set(this.caller, vp);
    const toVp = this.state.votingPowers.get(to) || { direct: 0, delegated: 0, total: 0 };
    toVp.delegated += power;
    toVp.total += power;
    this.state.votingPowers.set(to, toVp);
    this.state.delegations.set(delKey, { delegate: to, power, timestamp: this.state.blockHeight, active: true });
    return { ok: true, value: true };
  }

  undelegate(proposalId: number): Result<boolean> {
    const delKey = `${this.caller}-${proposalId}`;
    const del = this.state.delegations.get(delKey);
    if (!del || !del.active) return { ok: false, value: ERR_DELEGATION_NOT_FOUND };
    const power = del.power;
    const vp = this.state.votingPowers.get(this.caller)!;
    vp.direct += power;
    vp.total += power;
    const toVp = this.state.votingPowers.get(del.delegate)!;
    toVp.delegated -= power;
    toVp.total -= power;
    del.active = false;
    this.state.delegations.set(delKey, del);
    return { ok: true, value: true };
  }

  close(id: number): Result<boolean> {
    const proposal = this.state.proposals.get(id);
    if (!proposal) return { ok: false, value: ERR_INVALID_PROPOSAL_ID };
    if (this.state.blockHeight < proposal.endBlock || proposal.status !== "open") {
      return { ok: false, value: ERR_VOTING_NOT_OPEN };
    }
    const pp = this.state.proposalPowers.get(id)!;
    const total = pp.totalPower;
    const yes = pp.yesPower;
    const quorumOk = total > 0 && (yes * 100) / total >= this.state.quorumThreshold;
    const approved = quorumOk && (yes * 100) / total >= this.state.approvalThreshold;
    proposal.status = approved ? "approved" : "rejected";
    proposal.quorumMet = quorumOk;
    return { ok: true, value: approved };
  }

  setPower(voter: string, power: number): Result<boolean> {
    if (this.state.admin !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.votingPowers.set(voter, { direct: power, delegated: 0, total: power });
    return { ok: true, value: true };
  }

  getProposal(id: number): Proposal | null {
    return this.state.proposals.get(id) || null;
  }

  getVote(proposalId: number, voter: string): Vote | null {
    return this.state.votes.get(`${proposalId}-${voter}`) || null;
  }

  getDelegation(delegator: string, proposalId: number): Delegation | null {
    return this.state.delegations.get(`${delegator}-${proposalId}`) || null;
  }

  getVotingPower(voter: string): VotingPower | null {
    return this.state.votingPowers.get(voter) || null;
  }

  getProposalPower(id: number): ProposalPower | null {
    return this.state.proposalPowers.get(id) || null;
  }

  passed(id: number): boolean {
    const p = this.state.proposals.get(id);
    return p ? p.status === "approved" && p.quorumMet : false;
  }
}

describe("VotingContract", () => {
  let mock: VotingMock;

  beforeEach(() => {
    mock = new VotingMock();
    mock.reset();
  });

  it("initializes voting system successfully", () => {
    const result = mock.initialize(200, 40, 60, 5, 10);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(mock.state.votingDuration).toBe(200);
    expect(mock.state.quorumThreshold).toBe(40);
    expect(mock.state.approvalThreshold).toBe(60);
  });

  it("rejects re-initialization", () => {
    mock.initialize(100, 50, 50, 10, 5);
    const result = mock.initialize(200, 40, 60, 5, 10);
    expect(result.ok).toBe(false);
  });

  it("creates a proposal successfully", () => {
    mock.initialize(100, 50, 50, 10, 5);
    const result = mock.createProposal("Build schools", 1000);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);
    const p = mock.getProposal(0);
    expect(p?.description).toBe("Build schools");
    expect(p?.amount).toBe(1000);
    expect(p?.status).toBe("open");
  });

  it("rejects proposal with empty description", () => {
    mock.initialize(100, 50, 50, 10, 5);
    const result = mock.createProposal("", 1000);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_PROPOSAL_ID);
  });

  it("rejects proposal with zero amount", () => {
    mock.initialize(100, 50, 50, 10, 5);
    const result = mock.createProposal("Test", 0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_PROPOSAL_ID);
  });

  it("casts a yes vote successfully", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.setPower(mock.caller, 100);
    mock.createProposal("Test", 500);
    const result = mock.vote(0, true, 50);
    expect(result.ok).toBe(true);
    const vote = mock.getVote(0, mock.caller);
    expect(vote?.votedYes).toBe(true);
    expect(vote?.power).toBe(50);
    const p = mock.getProposal(0);
    expect(p?.yesVotes).toBe(1);
    expect(p?.totalVotes).toBe(1);
    const pp = mock.getProposalPower(0);
    expect(pp?.yesPower).toBe(50);
  });

  it("casts a no vote successfully", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.setPower(mock.caller, 100);
    mock.createProposal("Test", 500);
    const result = mock.vote(0, false, 30);
    expect(result.ok).toBe(true);
    const vote = mock.getVote(0, mock.caller);
    expect(vote?.votedYes).toBe(false);
    expect(vote?.power).toBe(30);
    const p = mock.getProposal(0);
    expect(p?.noVotes).toBe(1);
  });

  it("rejects vote after already voted", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.setPower(mock.caller, 100);
    mock.createProposal("Test", 500);
    mock.vote(0, true, 50);
    const result = mock.vote(0, false, 20);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ALREADY_VOTED);
  });

  it("rejects vote with insufficient balance", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.createProposal("Test", 500);
    const result = mock.vote(0, true, 50);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INSUFFICIENT_BALANCE);
  });

  it("rejects vote when not open", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.setPower(mock.caller, 100);
    mock.createProposal("Test", 500);
    mock.state.blockHeight = 150;
    const result = mock.vote(0, true, 50);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_VOTING_ENDED);
  });

  it("rejects vote for invalid proposal", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.setPower(mock.caller, 100);
    const result = mock.vote(999, true, 50);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_PROPOSAL_ID);
  });

  it("delegates vote successfully", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.setPower(mock.caller, 100);
    mock.createProposal("Test", 500);
    mock.caller = "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM";
    const result = mock.delegate(0, "ST2CYG4K2N3VZY4Q74T5E2G5G1Y0Z1X2W3V4U5T6");
    expect(result.ok).toBe(true);
    const del = mock.getDelegation(mock.caller, 0);
    expect(del?.delegate).toBe("ST2CYG4K2N3VZY4Q74T5E2G5G1Y0Z1X2W3V4U5T6");
    expect(del?.active).toBe(true);
    expect(mock.stxTransfers.length).toBe(1);
  });

  it("rejects delegation to self", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.setPower(mock.caller, 100);
    mock.createProposal("Test", 500);
    const result = mock.delegate(0, mock.caller);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_DELEGATE_TO_SELF);
  });

  it("rejects delegation with pending delegation", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.setPower(mock.caller, 100);
    mock.createProposal("Test", 500);
    mock.delegate(0, "ST2CY...");
    const result = mock.delegate(0, "ST3...");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_DELEGATION_PENDING);
  });

  it("rejects delegation with zero power", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.createProposal("Test", 500);
    const result = mock.delegate(0, "ST2CY...");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_VOTING_POWER);
  });

  it("undelegates vote successfully", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.setPower(mock.caller, 100);
    mock.createProposal("Test", 500);
    mock.delegate(0, "ST2...");
    const result = mock.undelegate(0);
    expect(result.ok).toBe(true);
    const del = mock.getDelegation(mock.caller, 0);
    expect(del?.active).toBe(false);
  });

  it("rejects undelegation without delegation", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.createProposal("Test", 500);
    const result = mock.undelegate(0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_DELEGATION_NOT_FOUND);
  });

  it("closes proposal and approves", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.setPower(mock.caller, 100);
    mock.createProposal("Test", 500);
    mock.vote(0, true, 100);
    mock.state.blockHeight = 150;
    const result = mock.close(0);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const p = mock.getProposal(0);
    expect(p?.status).toBe("approved");
    expect(p?.quorumMet).toBe(true);
  });

  it("updates voting power as admin", () => {
    mock.initialize(100, 50, 50, 10, 5);
    const result = mock.setPower("ST1TEST", 200);
    expect(result.ok).toBe(true);
    const vp = mock.getVotingPower("ST1TEST");
    expect(vp?.total).toBe(200);
  });

  it("rejects update voting power as non-admin", () => {
    mock.initialize(100, 50, 50, 10, 5);
    mock.caller = "ST3FAKE";
    const result = mock.setPower("ST1TEST", 200);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });
});