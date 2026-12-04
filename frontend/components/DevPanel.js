"use client";

import { useState } from "react";
import { JsonRpcProvider } from "ethers";
import { friendlyError } from "../lib/contracts";
import { useWallet } from "./WalletProvider";

// Wallets such as MetaMask block time-control calls, so these go straight to the local Hardhat node.
const localNode = () => new JsonRpcProvider("http://127.0.0.1:8545", 31337, { staticNetwork: true, cacheTimeout: -1 });

export default function DevPanel({ fundingDeadline, onChanged }) {
  const { chainId } = useWallet();
  const [message, setMessage] = useState("");
  if (chainId !== 31337) return null;

  async function mine(seconds) {
    try {
      setMessage("Advancing local time...");
      const node = localNode();
      if (seconds > 0) await node.send("evm_increaseTime", [seconds]);
      await node.send("hardhat_mine", ["0x1"]);
      const block = await node.getBlock("latest");
      setMessage("Local time updated");
      await onChanged(block.timestamp);
    } catch (error) {
      setMessage(friendlyError(error));
    }
  }

  async function toFundingDeadline() {
    try {
      const block = await localNode().getBlock("latest");
      await mine(Math.max(0, Number(fundingDeadline) - block.timestamp));
    } catch (error) {
      setMessage(friendlyError(error));
    }
  }

  return (
    <section className="card dev-panel">
      <div>
        <p className="eyebrow">Local demo controls</p>
        <h2>Skip time</h2>
      </div>
      <div className="button-row">
        <button className="secondary" onClick={() => mine(86400)}>1 day</button>
        <button className="secondary" onClick={() => mine(3 * 86400)}>3 days</button>
        <button className="secondary" onClick={toFundingDeadline}>To funding deadline</button>
      </div>
      {message && <p className="muted">{message}</p>}
    </section>
  );
}
