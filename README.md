# MilestoneVault

Decentralized crowdfunding with milestone-based escrow, built on Ethereum (Sepolia testnet).

Project Group 7, Arizona State University, Blockchain course, Fall 2026.
Team: Harshith Dharbi, Kamalesh Reddi Arugunta, Pratham Hegde, Sachin Kothandaraman, Sivasankar Annapureddy.

> **Status: demo-ready MVP, deployed to Sepolia.** The contracts, tests, local end-to-end demo, and MetaMask frontend are runnable.

## Deployed contracts

| Contract | Address | Explorer | Chain ID | Source commit | Deployment date |
| --- | --- | --- | --- | --- | --- |
| MockUSDC | `0xFdA89a9aB6541953bc36c973860df083C59EAD0f` | [Etherscan](https://sepolia.etherscan.io/address/0xFdA89a9aB6541953bc36c973860df083C59EAD0f) | 11155111 | `b84c5b8` | 2026-12-03 |
| CampaignFactory | `0x6D31d4233118C9C904BE6fa2B0898a69F7733B73` | [Etherscan](https://sepolia.etherscan.io/address/0x6D31d4233118C9C904BE6fa2B0898a69F7733B73) | 11155111 | `b84c5b8` | 2026-12-03 |

Full deployment metadata is in [`deployments/sepolia.json`](deployments/sepolia.json).

## Description

Reward-based crowdfunding platforms such as Kickstarter pay the creator the whole pool of backer money as soon as a campaign succeeds. After that, backers have no leverage if the creator stalls or disappears.

MilestoneVault locks contributions in a smart-contract escrow and releases them in tranches. Each tranche is paid only after backers vote that a promised milestone was delivered. If the funding goal is missed, a milestone is rejected twice, or a due date passes, backers withdraw their remaining share from the contract.

Blockchain fits because funds sit in code instead of a company's bank account, the release and refund rules are public and cannot change after deployment, and every payment and vote is auditable. The contract cannot check whether a prototype was really built, so backers act as the oracle: the creator posts evidence on IPFS and contribution-weighted votes decide each release.

## How it works

1. A creator calls `CampaignFactory.createCampaign` with a goal, a funding deadline, and a list of milestones (each with a percentage share and a due date).
2. Backers call `contribute` with mUSDC until the funding deadline.
3. After the deadline anyone calls `finalizeFunding`. If the goal was met the campaign becomes Active. If not, it is Cancelled and backers can `claimRefund`.
4. Before the milestone's due date, the creator calls `submitMilestone` with an IPFS CID of the evidence. A 3-day voting window opens.
5. Backers call `vote`. Vote weight equals the amount the backer contributed.
6. After the window anyone calls `finalizeVote`. With at least 20% of the raised funds voting and a majority of yes weight, that milestone's tranche is paid to the creator.
7. A rejected milestone can be resubmitted once, as long as its due date has not passed. A second rejection, or a missed due date (`cancelIfOverdue`, or a rejection that lands after the due date), cancels the campaign. Backers then call `claimRefund` for their pro-rata share of what has not been paid out.

## Repository layout

```
milestonevault/
  contracts/
    interfaces/
      ICampaign.sol          Campaign interface: types, events, function signatures
      ICampaignFactory.sol   Factory interface
    Campaign.sol             Escrow for one project
    CampaignFactory.sol      Deploys one Campaign per project, keeps a registry
    mocks/
      MockUSDC.sol           Test stablecoin with a faucet (6 decimals)
      ReentrantToken.sol     Test-only malicious callback token
  scripts/
    deploy.js                Deploys MockUSDC and CampaignFactory
    demo.js                  Runs the complete course demo
    copy-abi.js              Copies contract ABIs into the frontend
  test/                      Fixture-based Hardhat tests
  frontend/                  Next.js App Router dApp
  docs/DEMO.md               Recording checklist
  hardhat.config.js
  package.json
  .env.example
```

## Contract design

| Contract | Role |
| --- | --- |
| `CampaignFactory` | Deploys an isolated `Campaign` for each project so one exploit cannot drain every campaign. Stores the list of campaigns for the UI. |
| `Campaign` | Holds the escrowed tokens and runs the funding, voting, payout, and refund logic. |
| `MockUSDC` | Test stablecoin. Anyone can call `faucet()` for 1,000 mUSDC. |

Security choices carried over from the proposal:

- Refunds are pull-based. Backers withdraw, and the contract never loops over backers or pushes funds to them.
- State is updated before every token transfer (checks-effects-interactions).
- OpenZeppelin `ReentrancyGuard` and `SafeERC20` are used on every function that moves tokens.
- Only small values are stored on-chain. Descriptions, images, and milestone proof live on IPFS and only the CID is stored.

### Main parameters

| Parameter | Value |
| --- | --- |
| Voting window | 3 days |
| Quorum | 20% of total raised |
| Passing rule | Yes weight greater than no weight |
| Resubmissions per milestone | 1 |
| Milestone shares | Must add up to 10000 basis points (100%) |
| Milestone due dates | Strictly increasing, all after the funding deadline |

### Interface summary

Full signatures, types, events, and custom errors are in `contracts/interfaces/`.

| Function | Who | When |
| --- | --- | --- |
| `CampaignFactory.createCampaign(goal, fundingDeadline, milestones)` | Anyone (becomes creator) | Any time |
| `Campaign.contribute(amount)` | Backer | Funding, before the deadline |
| `Campaign.finalizeFunding()` | Anyone | After the funding deadline |
| `Campaign.submitMilestone(evidenceCid)` | Creator | Active, before the milestone due date |
| `Campaign.vote(approve)` | Backer | During the 3-day window, once per round |
| `Campaign.finalizeVote()` | Anyone | After the voting window |
| `Campaign.cancelIfOverdue()` | Anyone | Active, due date passed, no vote open |
| `Campaign.claimRefund()` | Backer | Cancelled, once |

Read-only views include `status`, `totalRaised`, `totalReleased`, `currentMilestone`, `getMilestone`, `contributionOf`, `hasVoted`, `votingEnds`, `yesWeight`, and `noWeight`. The frontend shows campaign state and event activity.

## Dependencies

- Node.js 18 or newer and npm
- Solidity 0.8.20 (installed by Hardhat)
- Hardhat 2.22+ and `@nomicfoundation/hardhat-toolbox` 5.x (includes ethers v6)
- OpenZeppelin Contracts 5.x (`ReentrancyGuard`, `SafeERC20`, `ERC20`)
- `dotenv` for reading `.env`
- MetaMask (browser wallet) for using the dApp
- Sepolia test ETH and an RPC URL (Alchemy or Infura) for deployment
- Pinata account for IPFS uploads (frontend, not needed for the contracts)

## Setup

```bash
git clone https://github.com/PratGit1606/milestonevault.git
cd milestonevault
npm ci
cp .env.example .env     # then fill in the values
npx hardhat compile
```

## Test

```bash
npx hardhat test
npx hardhat coverage
```

The suite covers factory validation and registries, funding outcomes, weighted voting, quorum and majority rules, tranche rounding, resubmission and cancellation, partial-release refunds, and a malicious token callback. The final run had **42 passing tests**. Line and branch coverage:

| Contract | Line coverage | Branch coverage |
| --- | ---: | ---: |
| Campaign.sol | 100% | 96.59% |
| CampaignFactory.sol | 100% | 100% |
| MockUSDC.sol | 100% | 100% |
| ReentrantToken.sol (test mock) | 100% | 50% |
| ICampaign.sol | 100% | 100% |
| ICampaignFactory.sol | 100% | 100% |

## Demo

Run the complete flow on Hardhat's in-process network:

```bash
npm run demo
```

The script deploys contracts, funds three backers, creates and funds a campaign, approves the first two milestones, cancels after the third milestone is rejected twice, pays pro-rata refunds, and prints every final balance.

For a persistent local chain used by MetaMask and the frontend, use separate terminals:

```bash
npm run node
npm run deploy:local
```

The deploy script writes the current contract addresses to `frontend/.env.local`.

## Frontend

First compile and copy the ABIs:

```bash
npx hardhat compile
npm run abi
```

Then install and start the app:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`. In MetaMask, add Localhost 8545 with chain ID `31337`, import one of the accounts printed by `npm run node`, and connect it. The app supports campaign creation, contributions, creator submissions, weighted voting, finalization, overdue cancellation, refunds, an event activity feed, and local time controls.

## Deploy

Local network:

```bash
npx hardhat node
npx hardhat run scripts/deploy.js --network localhost
```

Sepolia (needs `SEPOLIA_RPC_URL` and `DEPLOYER_PRIVATE_KEY` in `.env`):

```bash
npx hardhat run scripts/deploy.js --network sepolia
```

The script prints the MockUSDC and CampaignFactory addresses and writes them to `frontend/.env.local`.

## Using the app on Sepolia

1. Add or select Sepolia in MetaMask (chain ID `11155111`).
2. Get Sepolia ETH from a faucet to pay transaction fees.
3. Open the app, connect MetaMask, and click **Get test mUSDC**.
4. Create a campaign, or open an existing campaign.
5. Approve the campaign to spend your mUSDC, then contribute.
6. When a milestone is submitted, vote on the campaign page.

The voting window is 3 days on Sepolia and runs in real time. Use the local demo with time skipping to see a full run quickly.

## Scope

Committed for the MVP: factory and escrow contracts, contribution-weighted voting, refunds and timeouts, a Hardhat test suite, a working dApp, Sepolia deployment, and a live demo.

Stretch goals if time allows: creator reputation scores, quadratic voting, and an L2 deployment.

## Known gaps

- Backers cannot change their vote or withdraw during voting.
- Campaign titles and descriptions are not stored on-chain, so the MVP lists campaigns by address.
- Pinata/IPFS upload is optional. The creator can enter an existing IPFS CID.
- Event history scans from block zero, which is suitable for the local demo but should be indexed for production.
- Slither 0.11.6 reported 1 medium, 8 low, and 18 informational findings, with no high or critical findings. The medium finding is on the intentionally malicious `ReentrantToken` test mock. The low findings include seven timestamp comparisons in `Campaign` and a missing zero-address check in that test mock. The informational findings include assembly usage in OpenZeppelin and compiler pragma reports. The earlier `shareSum` uninitialized-local warning did not appear in this run.
- Votes cannot be changed after casting.
- A milestone share of 0% is allowed.
- The contracts are a course project and have not been audited. Do not use them with real funds.

## Team and contributions

Contributors are listed by `git shortlog -sn --all`: PratGit1606, Harshith Dharbi, Pratham Hegde, Sachin Kothandaraman, and Kamalesh Reddi Arugunta (commits under "unknown"). Commit counts are not a measure of total work.

## References

- Mollick, E. "Delivery Rates on Kickstarter." Wharton School, 2015.
- Buterin, V. "Ethereum: A Next-Generation Smart Contract and Decentralized Application Platform." 2014.
- Atzei, N., Bartoletti, M., Cimoli, T. "A survey of attacks on Ethereum smart contracts (SoK)." POST 2017.
- OpenZeppelin Contracts documentation, docs.openzeppelin.com/contracts.
- Benet, J. "IPFS: Content Addressed, Versioned, P2P File System." 2014.
