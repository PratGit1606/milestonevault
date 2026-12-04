const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");

const DAY = 24 * 60 * 60;
const VOTING_PERIOD = 3 * DAY;
const USDC = 10n ** 6n;
const tokens = (value) => BigInt(value) * USDC;

async function deployFixture() {
  const [owner, creator, backer1, backer2, backer3, outsider] = await ethers.getSigners();
  const usdc = await ethers.deployContract("MockUSDC");
  const factory = await ethers.deployContract("CampaignFactory", [await usdc.getAddress()]);
  return { owner, creator, backer1, backer2, backer3, outsider, usdc, factory };
}

async function createCampaignFixture() {
  const base = await loadFixture(deployFixture);
  const now = await time.latest();
  const fundingDeadline = now + DAY;
  const milestones = [
    [3000, fundingDeadline + 10 * DAY],
    [3000, fundingDeadline + 20 * DAY],
    [4000, fundingDeadline + 30 * DAY],
  ];
  await base.factory.connect(base.creator).createCampaign(tokens(3000), fundingDeadline, milestones);
  const address = await base.factory.campaignAt(0);
  const campaign = await ethers.getContractAt("Campaign", address);
  return { ...base, campaign, address, fundingDeadline, milestones };
}

async function fundedCampaignFixture() {
  const base = await loadFixture(createCampaignFixture);
  const funding = [tokens(1600), tokens(1000), tokens(400)];
  const backers = [base.backer1, base.backer2, base.backer3];
  for (let i = 0; i < backers.length; i++) {
    await base.usdc.mint(backers[i].address, funding[i]);
    await base.usdc.connect(backers[i]).approve(base.address, funding[i]);
    await base.campaign.connect(backers[i]).contribute(funding[i]);
  }
  await time.increaseTo(base.fundingDeadline);
  await base.campaign.finalizeFunding();
  return { ...base, funding, backers };
}

async function finishVote(campaign) {
  await time.increaseTo(await campaign.votingEnds());
  await campaign.finalizeVote();
}

describe("CampaignFactory", function () {
  it("creates campaigns and maintains both registries", async function () {
    const { factory, creator } = await loadFixture(deployFixture);
    const now = await time.latest();
    const deadline = now + DAY;
    await expect(factory.connect(creator).createCampaign(tokens(1), deadline, [[10000, deadline + DAY]]))
      .to.emit(factory, "CampaignCreated");
    const address = await factory.campaignAt(0);
    expect(await factory.campaignCount()).to.equal(1);
    expect(await factory.campaignsByCreator(creator.address)).to.deep.equal([address]);
    await expect(factory.campaignAt(1)).to.be.revertedWithCustomError(factory, "BadIndex").withArgs(1);
  });

  it("validates goal, deadline, due dates, and milestone shares", async function () {
    const { factory, creator } = await loadFixture(deployFixture);
    // these errors come from the Campaign constructor, so we need Campaign's abi to match them
    const Campaign = await ethers.getContractFactory("Campaign");
    const now = await time.latest();
    const deadline = now + DAY;
    await expect(factory.connect(creator).createCampaign(0, deadline, [[10000, deadline + DAY]]))
      .to.be.revertedWithCustomError(Campaign, "GoalIsZero");
    await expect(factory.connect(creator).createCampaign(1, now, [[10000, now + DAY]]))
      .to.be.revertedWithCustomError(Campaign, "DeadlineInPast");
    await expect(factory.connect(creator).createCampaign(1, deadline, []))
      .to.be.revertedWithCustomError(Campaign, "NoMilestones");
    await expect(factory.connect(creator).createCampaign(1, deadline, [[10000, deadline]]))
      .to.be.revertedWithCustomError(Campaign, "BadDueDateOrder").withArgs(0);
    await expect(factory.connect(creator).createCampaign(1, deadline, [[5000, deadline + 2 * DAY], [5000, deadline + DAY]]))
      .to.be.revertedWithCustomError(Campaign, "BadDueDateOrder").withArgs(1);
    await expect(factory.connect(creator).createCampaign(1, deadline, [[9000, deadline + DAY]]))
      .to.be.revertedWithCustomError(Campaign, "InvalidShareTotal").withArgs(9000);
  });

  it("rejects a zero token factory", async function () {
    const Factory = await ethers.getContractFactory("CampaignFactory");
    await expect(Factory.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(Factory, "ZeroToken");
  });

  it("rejects a zero token when deploying a campaign directly", async function () {
    const [, creator] = await ethers.getSigners();
    const Campaign = await ethers.getContractFactory("Campaign");
    const now = await time.latest();
    const fundingDeadline = now + DAY;
    await expect(Campaign.deploy(
      ethers.ZeroAddress,
      creator.address,
      tokens(1),
      fundingDeadline,
      [[10000, fundingDeadline + DAY]],
    )).to.be.revertedWithCustomError(Campaign, "ZeroAddress");
  });

  it("rejects out-of-range milestone reads", async function () {
    const { campaign } = await loadFixture(createCampaignFixture);
    await expect(campaign.getMilestone(3)).to.be.revertedWithCustomError(campaign, "BadIndex").withArgs(3);
  });
});

describe("Funding", function () {
  it("accepts contributions and records vote weight", async function () {
    const { usdc, campaign, address, backer1 } = await loadFixture(createCampaignFixture);
    await usdc.mint(backer1.address, tokens(50));
    await usdc.connect(backer1).approve(address, tokens(50));
    await expect(campaign.connect(backer1).contribute(tokens(50)))
      .to.emit(campaign, "Contributed").withArgs(backer1.address, tokens(50), tokens(50));
    expect(await campaign.contributionOf(backer1.address)).to.equal(tokens(50));
    expect(await usdc.balanceOf(address)).to.equal(tokens(50));
    await expect(campaign.connect(backer1).contribute(0)).to.be.revertedWithCustomError(campaign, "AmountIsZero");
  });

  it("closes funding at the deadline", async function () {
    const { usdc, campaign, address, backer1, fundingDeadline } = await loadFixture(createCampaignFixture);
    await usdc.mint(backer1.address, tokens(1));
    await usdc.connect(backer1).approve(address, tokens(1));
    await time.increaseTo(fundingDeadline);
    await expect(campaign.connect(backer1).contribute(tokens(1))).to.be.revertedWithCustomError(campaign, "FundingClosed");
  });

  it("activates when the goal is met", async function () {
    const { campaign } = await loadFixture(fundedCampaignFixture);
    expect(await campaign.status()).to.equal(1);
    // WrongStatus(expected, actual): expected Funding (0) but it's Active (1)
    await expect(campaign.finalizeFunding()).to.be.revertedWithCustomError(campaign, "WrongStatus").withArgs(0, 1);
  });

  it("cancels when the goal is missed", async function () {
    const { usdc, campaign, address, backer1, fundingDeadline } = await loadFixture(createCampaignFixture);
    await usdc.mint(backer1.address, tokens(10));
    await usdc.connect(backer1).approve(address, tokens(10));
    await campaign.connect(backer1).contribute(tokens(10));
    await expect(campaign.finalizeFunding()).to.be.revertedWithCustomError(campaign, "FundingStillOpen");
    await time.increaseTo(fundingDeadline);
    await expect(campaign.finalizeFunding()).to.emit(campaign, "FundingFinalized").withArgs(false, tokens(10));
    expect(await campaign.status()).to.equal(2);
  });
});

describe("Voting", function () {
  it("counts weighted votes and blocks invalid voters", async function () {
    const { campaign, creator, backer1, backer2, outsider, funding } = await loadFixture(fundedCampaignFixture);
    await campaign.connect(creator).submitMilestone("bafy-evidence");
    await expect(campaign.connect(backer1).vote(true))
      .to.emit(campaign, "Voted").withArgs(0, backer1.address, true, funding[0]);
    await campaign.connect(backer2).vote(false);
    expect(await campaign.yesWeight()).to.equal(funding[0]);
    expect(await campaign.noWeight()).to.equal(funding[1]);
    expect(await campaign.hasVoted(backer1.address)).to.equal(true);
    await expect(campaign.connect(backer1).vote(true)).to.be.revertedWithCustomError(campaign, "AlreadyVoted");
    await expect(campaign.connect(outsider).vote(true)).to.be.revertedWithCustomError(campaign, "NotABacker");
  });

  it("requires quorum", async function () {
    const { campaign, creator, backer3 } = await loadFixture(fundedCampaignFixture);
    await campaign.connect(creator).submitMilestone("cid");
    await campaign.connect(backer3).vote(true);
    await finishVote(campaign);
    expect((await campaign.getMilestone(0)).status).to.equal(3);
    expect(await campaign.status()).to.equal(1);
  });

  it("requires a strict yes majority", async function () {
    const { campaign, creator, backer2, backer3 } = await loadFixture(fundedCampaignFixture);
    await campaign.connect(creator).submitMilestone("cid");
    await campaign.connect(backer3).vote(true);
    await campaign.connect(backer2).vote(false);
    await finishVote(campaign);
    expect((await campaign.getMilestone(0)).status).to.equal(3);
  });

  it("enforces the voting window", async function () {
    const { campaign, creator, backer1 } = await loadFixture(fundedCampaignFixture);
    await expect(campaign.connect(backer1).vote(true)).to.be.revertedWithCustomError(campaign, "NoOpenVote");
    await campaign.connect(creator).submitMilestone("cid");
    await expect(campaign.finalizeVote()).to.be.revertedWithCustomError(campaign, "VotingStillOpen");
    const votingEnds = await campaign.votingEnds();
    await time.increaseTo(votingEnds);
    await expect(campaign.connect(backer1).vote(true)).to.be.revertedWithCustomError(campaign, "VotingClosed");
  });

  it("limits submission to the creator with nonempty evidence", async function () {
    const { campaign, creator, outsider } = await loadFixture(fundedCampaignFixture);
    await expect(campaign.connect(outsider).submitMilestone("cid")).to.be.revertedWithCustomError(campaign, "NotCreator");
    await expect(campaign.connect(creator).submitMilestone("")).to.be.revertedWithCustomError(campaign, "EmptyEvidence");
    await campaign.connect(creator).submitMilestone("cid");
    await expect(campaign.connect(creator).submitMilestone("again")).to.be.revertedWithCustomError(campaign, "CannotSubmitNow");
  });
});

describe("Payouts and rejection", function () {
  it("uses tranche shares and gives rounding dust to the last tranche", async function () {
    const { creator, backer1, usdc, factory } = await loadFixture(deployFixture);
    const now = await time.latest();
    const deadline = now + DAY;
    const total = 1_000_001n;
    await factory.connect(creator).createCampaign(total, deadline, [
      [3333, deadline + 10 * DAY], [3333, deadline + 20 * DAY], [3334, deadline + 30 * DAY],
    ]);
    const address = await factory.campaignAt(0);
    const campaign = await ethers.getContractAt("Campaign", address);
    await usdc.mint(backer1.address, total);
    await usdc.connect(backer1).approve(address, total);
    await campaign.connect(backer1).contribute(total);
    await time.increaseTo(deadline);
    await campaign.finalizeFunding();

    const expected = [(total * 3333n) / 10000n, (total * 3333n) / 10000n];
    expected.push(total - expected[0] - expected[1]);
    for (let i = 0; i < 3; i++) {
      await campaign.connect(creator).submitMilestone(`cid-${i}`);
      await campaign.connect(backer1).vote(true);
      await expect(campaign.finalizeVote()).to.be.revertedWithCustomError(campaign, "VotingStillOpen");
      await time.increase(VOTING_PERIOD);
      await expect(campaign.finalizeVote()).to.emit(campaign, "MilestoneApproved").withArgs(i, expected[i]);
    }
    expect(await usdc.balanceOf(creator.address)).to.equal(total);
    expect(await campaign.totalReleased()).to.equal(total);
    expect(await campaign.status()).to.equal(3);
  });

  it("allows one resubmission and cancels after the second rejection", async function () {
    const { campaign, creator, backer1 } = await loadFixture(fundedCampaignFixture);
    await campaign.connect(creator).submitMilestone("first");
    await campaign.connect(backer1).vote(false);
    await finishVote(campaign);
    let milestone = await campaign.getMilestone(0);
    expect(milestone.status).to.equal(3);
    expect(milestone.attempts).to.equal(1);

    await campaign.connect(creator).submitMilestone("second");
    await campaign.connect(backer1).vote(false);
    await time.increaseTo(await campaign.votingEnds());
    await expect(campaign.finalizeVote()).to.emit(campaign, "CampaignCancelled").withArgs("milestone rejected twice");
    expect(await campaign.status()).to.equal(2);
    await expect(campaign.connect(creator).submitMilestone("third"))
      .to.be.revertedWithCustomError(campaign, "WrongStatus").withArgs(1, 2);
  });

  it("cancels an overdue pending milestone", async function () {
    const { campaign, milestones } = await loadFixture(fundedCampaignFixture);
    await time.increaseTo(milestones[0][1] + 1);
    await expect(campaign.cancelIfOverdue()).to.emit(campaign, "CampaignCancelled").withArgs("milestone overdue");
    expect(await campaign.status()).to.equal(2);
  });

  it("rejects milestone submission after its due date", async function () {
    const { campaign, creator, milestones } = await loadFixture(fundedCampaignFixture);
    await time.increaseTo(milestones[0][1] + 1);
    await expect(campaign.connect(creator).submitMilestone("late-cid"))
      .to.be.revertedWithCustomError(campaign, "MilestoneOverdue");
  });

  it("rejects overdue cancellation before the due date", async function () {
    const { campaign } = await loadFixture(fundedCampaignFixture);
    await expect(campaign.cancelIfOverdue()).to.be.revertedWithCustomError(campaign, "NotOverdue");
  });

  it("will not cancel while a vote is open", async function () {
    const { campaign, creator, milestones } = await loadFixture(fundedCampaignFixture);
    await campaign.connect(creator).submitMilestone("cid");
    await time.increaseTo(milestones[0][1] + 1);
    await expect(campaign.cancelIfOverdue()).to.be.revertedWithCustomError(campaign, "VoteInProgress");
  });

  it("cancels when a rejected vote finishes after its due date", async function () {
    const { campaign, creator, backer1, milestones } = await loadFixture(fundedCampaignFixture);
    await time.increaseTo(milestones[0][1] - DAY);
    await campaign.connect(creator).submitMilestone("late-cid");
    await campaign.connect(backer1).vote(false);
    await time.increaseTo(await campaign.votingEnds());
    await expect(campaign.finalizeVote()).to.emit(campaign, "CampaignCancelled").withArgs("milestone overdue");
  });
});

describe("Refunds", function () {
  it("pays pro-rata refunds after a partial release and blocks double claims", async function () {
    const { campaign, creator, backer1, backer2, backer3, usdc, funding } = await loadFixture(fundedCampaignFixture);
    await expect(campaign.connect(backer1).claimRefund())
      .to.be.revertedWithCustomError(campaign, "WrongStatus").withArgs(2, 1);

    await campaign.connect(creator).submitMilestone("approved");
    await campaign.connect(backer1).vote(true);
    await finishVote(campaign);
    expect(await campaign.totalReleased()).to.equal(tokens(900));

    for (const cid of ["reject-one", "reject-two"]) {
      await campaign.connect(creator).submitMilestone(cid);
      await campaign.connect(backer1).vote(false);
      await finishVote(campaign);
    }

    const remaining = tokens(2100);
    const recipients = [backer1, backer2, backer3];
    for (let i = 0; i < recipients.length; i++) {
      const expected = (funding[i] * remaining) / tokens(3000);
      await expect(() => campaign.connect(recipients[i]).claimRefund())
        .to.changeTokenBalance(usdc, recipients[i], expected);
    }
    await expect(campaign.connect(backer1).claimRefund()).to.be.revertedWithCustomError(campaign, "AlreadyRefunded");
  });

  it("blocks refund claims by non-backers", async function () {
    const { campaign, outsider } = await loadFixture(fundedCampaignFixture);
    await time.increaseTo((await campaign.getMilestone(0)).dueDate + 1n);
    await campaign.cancelIfOverdue();
    await expect(campaign.connect(outsider).claimRefund()).to.be.revertedWithCustomError(campaign, "NothingToRefund");
  });
});

describe("Reentrancy", function () {
  it("blocks a malicious token callback during payout", async function () {
    const [creator, backer] = await ethers.getSigners();
    const token = await ethers.deployContract("ReentrantToken");
    const factory = await ethers.deployContract("CampaignFactory", [await token.getAddress()]);
    const now = await time.latest();
    const deadline = now + DAY;
    await factory.connect(creator).createCampaign(1000, deadline, [[10000, deadline + 10 * DAY]]);
    const address = await factory.campaignAt(0);
    const campaign = await ethers.getContractAt("Campaign", address);
    await token.mint(backer.address, 1000);
    await token.connect(backer).approve(address, 1000);
    await campaign.connect(backer).contribute(1000);
    await time.increaseTo(deadline);
    await campaign.finalizeFunding();
    await campaign.connect(creator).submitMilestone("cid");
    await campaign.connect(backer).vote(true);
    await time.increaseTo(await campaign.votingEnds());
    await token.armCallback(address, campaign.interface.encodeFunctionData("finalizeVote"));

    await campaign.finalizeVote();
    expect(await token.callbackSucceeded()).to.equal(false);
    expect(await token.balanceOf(creator.address)).to.equal(1000);
    expect(await token.balanceOf(address)).to.equal(0);
    expect(await campaign.status()).to.equal(3);
  });
});

describe("Edge cases", function () {
  it("rejects a zero creator when deploying a campaign directly", async function () {
    const usdc = await ethers.deployContract("MockUSDC");
    const Campaign = await ethers.getContractFactory("Campaign");
    const deadline = (await time.latest()) + DAY;
    await expect(Campaign.deploy(await usdc.getAddress(), ethers.ZeroAddress, 1, deadline, [[10000, deadline + DAY]]))
      .to.be.revertedWithCustomError(Campaign, "ZeroAddress");
  });

  it("reports milestone count and stores milestone inputs", async function () {
    const { campaign, milestones } = await loadFixture(createCampaignFixture);
    expect(await campaign.milestoneCount()).to.equal(3);
    const m = await campaign.getMilestone(2);
    expect(m.shareBps).to.equal(milestones[2][0]);
    expect(m.dueDate).to.equal(milestones[2][1]);
    expect(m.status).to.equal(0);
    expect(m.attempts).to.equal(0);
  });

  it("accumulates repeat contributions and accepts one at deadline - 1", async function () {
    const { usdc, campaign, address, backer1, fundingDeadline } = await loadFixture(createCampaignFixture);
    await usdc.mint(backer1.address, tokens(30));
    await usdc.connect(backer1).approve(address, tokens(30));
    await campaign.connect(backer1).contribute(tokens(10));
    await time.setNextBlockTimestamp(fundingDeadline - 1);
    await campaign.connect(backer1).contribute(tokens(20));
    expect(await campaign.contributionOf(backer1.address)).to.equal(tokens(30));
    expect(await campaign.totalRaised()).to.equal(tokens(30));
  });

  it("activates when exactly the goal is raised", async function () {
    const { usdc, campaign, address, backer1, fundingDeadline } = await loadFixture(createCampaignFixture);
    await usdc.mint(backer1.address, tokens(3000));
    await usdc.connect(backer1).approve(address, tokens(3000));
    await campaign.connect(backer1).contribute(tokens(3000));
    await time.increaseTo(fundingDeadline);
    await expect(campaign.finalizeFunding()).to.emit(campaign, "FundingFinalized").withArgs(true, tokens(3000));
  });

  it("cancels with zero raised and has nothing to refund", async function () {
    const { campaign, backer1, fundingDeadline } = await loadFixture(createCampaignFixture);
    await time.increaseTo(fundingDeadline);
    await expect(campaign.finalizeFunding()).to.emit(campaign, "CampaignCancelled").withArgs("goal not met");
    await expect(campaign.connect(backer1).claimRefund()).to.be.revertedWithCustomError(campaign, "NothingToRefund");
  });

  it("refunds every backer in full when the goal is missed", async function () {
    const { usdc, campaign, address, backer1, backer2, fundingDeadline } = await loadFixture(createCampaignFixture);
    const amounts = [tokens(7), tokens(13)];
    const backers = [backer1, backer2];
    for (let i = 0; i < 2; i++) {
      await usdc.mint(backers[i].address, amounts[i]);
      await usdc.connect(backers[i]).approve(address, amounts[i]);
      await campaign.connect(backers[i]).contribute(amounts[i]);
    }
    await time.increaseTo(fundingDeadline);
    await campaign.finalizeFunding();
    for (let i = 0; i < 2; i++) {
      await expect(campaign.connect(backers[i]).claimRefund())
        .to.emit(campaign, "Refunded").withArgs(backers[i].address, amounts[i]);
    }
    expect(await usdc.balanceOf(address)).to.equal(0);
  });

  it("enforces status guards on every state-changing function", async function () {
    const { campaign, creator, backer1 } = await loadFixture(createCampaignFixture);
    // still Funding (0)
    await expect(campaign.connect(backer1).vote(true)).to.be.revertedWithCustomError(campaign, "WrongStatus").withArgs(1, 0);
    await expect(campaign.finalizeVote()).to.be.revertedWithCustomError(campaign, "WrongStatus").withArgs(1, 0);
    await expect(campaign.cancelIfOverdue()).to.be.revertedWithCustomError(campaign, "WrongStatus").withArgs(1, 0);
    await expect(campaign.connect(creator).submitMilestone("cid")).to.be.revertedWithCustomError(campaign, "WrongStatus").withArgs(1, 0);
    await expect(campaign.connect(backer1).claimRefund()).to.be.revertedWithCustomError(campaign, "WrongStatus").withArgs(2, 0);
  });

  it("blocks contributions once the campaign is Active", async function () {
    const { usdc, campaign, address, outsider } = await loadFixture(fundedCampaignFixture);
    await usdc.mint(outsider.address, tokens(1));
    await usdc.connect(outsider).approve(address, tokens(1));
    await expect(campaign.connect(outsider).contribute(tokens(1)))
      .to.be.revertedWithCustomError(campaign, "WrongStatus").withArgs(0, 1);
  });

  it("will not finalize a vote that was never opened", async function () {
    const { campaign } = await loadFixture(fundedCampaignFixture);
    await expect(campaign.finalizeVote()).to.be.revertedWithCustomError(campaign, "NoOpenVote");
  });

  it("does not let a second finalizeVote pay out twice", async function () {
    const { campaign, creator, backer1 } = await loadFixture(fundedCampaignFixture);
    await campaign.connect(creator).submitMilestone("cid");
    await campaign.connect(backer1).vote(true);
    await finishVote(campaign);
    // milestone 1 is now Pending, so there is no open vote to finalize again
    await expect(campaign.finalizeVote()).to.be.revertedWithCustomError(campaign, "NoOpenVote");
    expect(await campaign.totalReleased()).to.equal(tokens(900));
  });

  it("reaches quorum at exactly 20% and misses it just below", async function () {
    const { usdc, factory, creator, backer1, backer2 } = await loadFixture(deployFixture);
    const deadline = (await time.latest()) + DAY;
    // two campaigns of 1000 raised; the voter holds exactly 200 in one and 199.999999 in the other
    const cases = [[tokens(200), 2], [tokens(200) - 1n, 3]];
    for (let i = 0; i < cases.length; i++) {
      await factory.connect(creator).createCampaign(tokens(1000), deadline, [[10000, deadline + 10 * DAY]]);
      const campaign = await ethers.getContractAt("Campaign", await factory.campaignAt(i));
      const address = await campaign.getAddress();
      const [voterAmount] = cases[i];
      for (const [who, amt] of [[backer1, voterAmount], [backer2, tokens(1000) - voterAmount]]) {
        await usdc.mint(who.address, amt);
        await usdc.connect(who).approve(address, amt);
        await campaign.connect(who).contribute(amt);
      }
    }
    await time.increaseTo(deadline);
    for (let i = 0; i < cases.length; i++) {
      const campaign = await ethers.getContractAt("Campaign", await factory.campaignAt(i));
      await campaign.finalizeFunding();
      await campaign.connect(creator).submitMilestone("cid");
      await campaign.connect(backer1).vote(true);
      await finishVote(campaign);
      expect((await campaign.getMilestone(0)).status).to.equal(cases[i][1]);
    }
  });

  it("approves a resubmitted milestone and resets votes between rounds", async function () {
    const { usdc, campaign, creator, backer1, backer2 } = await loadFixture(fundedCampaignFixture);
    await campaign.connect(creator).submitMilestone("first");
    await campaign.connect(backer1).vote(false);
    await finishVote(campaign);

    await expect(campaign.connect(creator).submitMilestone("second"))
      .to.emit(campaign, "MilestoneSubmitted");
    expect(await campaign.yesWeight()).to.equal(0);
    expect(await campaign.noWeight()).to.equal(0);
    expect(await campaign.hasVoted(backer1.address)).to.equal(false);
    expect((await campaign.getMilestone(0)).evidenceCid).to.equal("second");

    await campaign.connect(backer1).vote(true);
    await campaign.connect(backer2).vote(true);
    await time.increaseTo(await campaign.votingEnds());
    await expect(() => campaign.finalizeVote()).to.changeTokenBalance(usdc, creator, tokens(900));
    const m = await campaign.getMilestone(0);
    expect(m.status).to.equal(2);
    expect(m.attempts).to.equal(2);
    expect(await campaign.currentMilestone()).to.equal(1);
    // the next milestone starts fresh with two attempts of its own
    expect((await campaign.getMilestone(1)).attempts).to.equal(0);
  });

  it("cancels when a rejected milestone is never resubmitted before its due date", async function () {
    const { campaign, creator, backer1, milestones } = await loadFixture(fundedCampaignFixture);
    await campaign.connect(creator).submitMilestone("cid");
    await campaign.connect(backer1).vote(false);
    await finishVote(campaign);
    expect(await campaign.status()).to.equal(1);
    await time.increaseTo(milestones[0][1] + 1);
    await expect(campaign.cancelIfOverdue()).to.emit(campaign, "CampaignCancelled").withArgs("milestone overdue");
  });

  it("cancels on a later overdue milestone and refunds only the unreleased balance", async function () {
    const { usdc, campaign, address, creator, backer1, backers, funding, milestones } = await loadFixture(fundedCampaignFixture);
    await campaign.connect(creator).submitMilestone("m0");
    await campaign.connect(backer1).vote(true);
    await finishVote(campaign);
    await time.increaseTo(milestones[1][1] + 1);
    await campaign.cancelIfOverdue();
    const remaining = tokens(3000) - tokens(900);
    for (let i = 0; i < backers.length; i++) {
      await campaign.connect(backers[i]).claimRefund();
      expect(await usdc.balanceOf(backers[i].address)).to.equal((funding[i] * remaining) / tokens(3000));
    }
    expect(await usdc.balanceOf(address)).to.equal(0);
  });

  it("never refunds more than the escrow holds when shares round down", async function () {
    const { usdc, factory, creator, backer1, backer2, backer3 } = await loadFixture(deployFixture);
    const deadline = (await time.latest()) + DAY;
    await factory.connect(creator).createCampaign(10n, deadline, [[3333, deadline + 10 * DAY], [6667, deadline + 20 * DAY]]);
    const campaign = await ethers.getContractAt("Campaign", await factory.campaignAt(0));
    const address = await campaign.getAddress();
    const backers = [backer1, backer2, backer3];
    const amounts = [3n, 3n, 5n]; // 11 raised, awkward for every division
    for (let i = 0; i < 3; i++) {
      await usdc.mint(backers[i].address, amounts[i]);
      await usdc.connect(backers[i]).approve(address, amounts[i]);
      await campaign.connect(backers[i]).contribute(amounts[i]);
    }
    await time.increaseTo(deadline);
    await campaign.finalizeFunding();
    await campaign.connect(creator).submitMilestone("m0");
    await campaign.connect(backer3).vote(true);
    await finishVote(campaign);
    expect(await campaign.totalReleased()).to.equal(3n); // 11 * 3333 / 10000 = 3
    await time.increaseTo((await campaign.getMilestone(1)).dueDate + 1n);
    await campaign.cancelIfOverdue();
    for (const b of backers) await campaign.connect(b).claimRefund();
    // 8 left to share among 3/11, 3/11, 5/11 -> 2 + 2 + 3 = 7, 1 unit of dust stays behind
    expect(await usdc.balanceOf(address)).to.equal(1n);
  });

  it("rejects every action after the campaign completes", async function () {
    const { factory, usdc, creator, backer1 } = await loadFixture(deployFixture);
    const deadline = (await time.latest()) + DAY;
    await factory.connect(creator).createCampaign(tokens(1), deadline, [[10000, deadline + DAY]]);
    const campaign = await ethers.getContractAt("Campaign", await factory.campaignAt(0));
    const address = await campaign.getAddress();
    await usdc.mint(backer1.address, tokens(1));
    await usdc.connect(backer1).approve(address, tokens(1));
    await campaign.connect(backer1).contribute(tokens(1));
    await time.increaseTo(deadline);
    await campaign.finalizeFunding();
    await campaign.connect(creator).submitMilestone("only");
    await campaign.connect(backer1).vote(true);
    await finishVote(campaign);
    expect(await campaign.status()).to.equal(3);
    await time.increase(10 * DAY);
    await expect(campaign.cancelIfOverdue()).to.be.revertedWithCustomError(campaign, "WrongStatus").withArgs(1, 3);
    await expect(campaign.connect(backer1).claimRefund()).to.be.revertedWithCustomError(campaign, "WrongStatus").withArgs(2, 3);
    await expect(campaign.connect(creator).submitMilestone("x")).to.be.revertedWithCustomError(campaign, "WrongStatus").withArgs(1, 3);
  });

  it("lets a creator who also backed the campaign vote with their contribution", async function () {
    // documents current behaviour: the creator is not excluded from voting
    const { usdc, campaign, address, creator, fundingDeadline } = await loadFixture(createCampaignFixture);
    await usdc.mint(creator.address, tokens(3000));
    await usdc.connect(creator).approve(address, tokens(3000));
    await campaign.connect(creator).contribute(tokens(3000));
    await time.increaseTo(fundingDeadline);
    await campaign.finalizeFunding();
    await campaign.connect(creator).submitMilestone("self-approved");
    await campaign.connect(creator).vote(true);
    await finishVote(campaign);
    expect((await campaign.getMilestone(0)).status).to.equal(2);
  });
});

describe("MockUSDC", function () {
  it("uses 6 decimals and mints the faucet amount", async function () {
    const { usdc, outsider } = await loadFixture(deployFixture);
    expect(await usdc.decimals()).to.equal(6);
    await usdc.connect(outsider).faucet();
    expect(await usdc.balanceOf(outsider.address)).to.equal(tokens(1000));
  });
});
