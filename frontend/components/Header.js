"use client";

import Link from "next/link";
import { useState } from "react";
import { EXPECTED_CHAIN_ID, FACTORY_ADDRESS, USDC_ADDRESS, friendlyError, shortAddress, usdcContract } from "../lib/contracts";
import { useWallet } from "./WalletProvider";

export default function Header() {
  const { signer, account, balance, chainId, connect, refreshBalance } = useWallet();
  const [message, setMessage] = useState("");

  async function faucet() {
    try {
      setMessage("Faucet transaction pending...");
      const tx = await usdcContract(signer).faucet();
      await tx.wait();
      await refreshBalance();
      setMessage("Added 1,000 mUSDC");
    } catch (error) {
      setMessage(friendlyError(error));
    }
  }

  async function switchNetwork() {
    try {
      const chainHex = `0x${EXPECTED_CHAIN_ID.toString(16)}`;
      try {
        await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainHex }] });
      } catch (error) {
        if (error.code !== 4902 || EXPECTED_CHAIN_ID !== 31337) throw error;
        await window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [{ chainId: chainHex, chainName: "Hardhat Local", rpcUrls: ["http://127.0.0.1:8545"], nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 } }],
        });
      }
    } catch (error) {
      setMessage(friendlyError(error));
    }
  }

  return (
    <header className="header">
      <Link href="/" className="brand">MilestoneVault</Link>
      <div className="wallet">
        {message && <span className="header-message">{message}</span>}
        {account ? (
          <>
            <span className="balance">{balance} mUSDC</span>
            {(chainId === 31337 || chainId === 11155111) && <button className="secondary small" onClick={faucet}>Get test mUSDC</button>}
            <span className="address">{shortAddress(account)}</span>
          </>
        ) : (
          <button onClick={connect}>Connect wallet</button>
        )}
      </div>
      {chainId !== null && chainId !== EXPECTED_CHAIN_ID && <div className="notice" role="alert">Wrong network. <button className="secondary small" onClick={switchNetwork}>Switch network</button></div>}
      {EXPECTED_CHAIN_ID === 11155111 && <p className="muted mono">Campaign: <a href={`https://sepolia.etherscan.io/address/${FACTORY_ADDRESS}`} target="_blank" rel="noreferrer">{shortAddress(FACTORY_ADDRESS)}</a> · Token: <a href={`https://sepolia.etherscan.io/address/${USDC_ADDRESS}`} target="_blank" rel="noreferrer">{shortAddress(USDC_ADDRESS)}</a></p>}
    </header>
  );
}
