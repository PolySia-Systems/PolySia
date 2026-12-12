import {useRef, useState, type ReactNode} from "react";
import {Copy} from "lucide-react";
import {Button} from "./components/ui/button";
import "./wallet-address.css";

type Props = {address:string; children?:ReactNode};

/** Reset clipboard feedback and pending UI effects when the visible identity changes. */
export function WalletAddress(props:Props) {
  return <AddressControl key={props.address} {...props}/>;
}

function AddressControl({address,children}:Props) {
  const [notice,setNotice] = useState("");
  const text = useRef<HTMLElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setNotice("Wallet address copied.");
    } catch {
      const code = text.current, selection = window.getSelection();
      if (code && selection) {
        code.focus();
        const range = document.createRange();
        range.selectNodeContents(code);
        selection.removeAllRanges();
        selection.addRange(range);
        setNotice("Address selected. Use your device’s Copy command.");
      } else {
        setNotice("Select the displayed address to copy it.");
      }
    }
  }
  return <div className="wallet-address">
    <code dir="ltr" ref={text} tabIndex={-1}>{address}</code>
    <Button type="button" variant="outline" onClick={()=>void copy()}><Copy aria-hidden="true"/>Copy wallet address</Button>
    {children}
    <span role="status">{notice}</span>
  </div>;
}
