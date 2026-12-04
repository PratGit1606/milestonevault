# Frontend

Small Next.js App Router client for MilestoneVault. It uses ethers v6 and MetaMask.

## Local Hardhat setup

From the repository root:

```bash
npm ci
npx hardhat compile
npm run abi
npx hardhat node
```

In another terminal, run `npm run deploy:local`. It writes local contract addresses to `frontend/.env.local`. Then start the app:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`. Add Hardhat Local in MetaMask with RPC `http://127.0.0.1:8545`, chain ID `31337`, and currency `ETH`. Import an account printed by the local node.

## Sepolia setup

Copy `.env.example` to `.env.local`, uncomment the Sepolia address lines, and run:

```bash
cd frontend
npm install
npm run dev
```

Use Sepolia in MetaMask (chain ID `11155111`), get Sepolia ETH from a faucet, then click **Get test mUSDC**. The token faucet is public. The 3-day voting window runs in real time on Sepolia. The dev panel for skipping time appears only on local chain. The app links the deployed campaign factory, token, and campaign addresses to Sepolia Etherscan.

The local address placeholders and Sepolia values are in `.env.example`. Pinata uploads are optional. A creator can enter an IPFS CID when submitting evidence.
