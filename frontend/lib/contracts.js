import { Contract, Interface, formatUnits, parseUnits } from "ethers";
import CampaignAbi from "../abi/Campaign.json";
import FactoryAbi from "../abi/CampaignFactory.json";
import UsdcAbi from "../abi/MockUSDC.json";

export const FACTORY_ADDRESS = process.env.NEXT_PUBLIC_FACTORY_ADDRESS || "";
export const USDC_ADDRESS = process.env.NEXT_PUBLIC_USDC_ADDRESS || "";
export const EXPECTED_CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID || 31337);
export const STATUS = ["Funding", "Active", "Cancelled", "Completed"];
export const MILESTONE_STATUS = ["Pending", "Voting", "Approved", "Rejected"];

export const formatUsdc = (value) => Number(formatUnits(value || 0n, 6)).toLocaleString(undefined, {
  maximumFractionDigits: 2,
});

export const parseUsdc = (value) => parseUnits(value, 6);
export const shortAddress = (value) => value ? `${value.slice(0, 6)}...${value.slice(-4)}` : "";

export function factoryContract(runner) {
  return new Contract(FACTORY_ADDRESS, FactoryAbi, runner);
}

export function campaignContract(address, runner) {
  return new Contract(address, CampaignAbi, runner);
}

export function usdcContract(runner) {
  return new Contract(USDC_ADDRESS, UsdcAbi, runner);
}

// all the custom errors from both contracts. the factory abi doesnt have Campaign's errors
// but createCampaign can still revert with them (from the Campaign constructor)
const errorInterface = new Interface([...CampaignAbi, ...FactoryAbi].filter((item) => item.type === "error"));

function customErrorName(error) {
  if (error?.revert?.name) return error.revert.name;
  if (typeof error?.data !== "string" || error.data.length < 10) return null;
  try {
    return errorInterface.parseError(error.data)?.name || null;
  } catch {
    return null;
  }
}

export function friendlyError(error) {
  // turn the error name into a message, e.g. NotABacker -> "Not a backer"
  const name = customErrorName(error);
  if (name) {
    const words = name.replace(/([A-Z])/g, " $1").trim().toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  const raw = error?.reason || error?.shortMessage || error?.info?.error?.message || error?.message || "Transaction failed";
  if (raw.includes("user rejected")) return "Transaction rejected in MetaMask";
  if (raw.includes("insufficient funds")) return "Not enough ETH for gas";
  return raw.replace("execution reverted: ", "").slice(0, 180);
}
