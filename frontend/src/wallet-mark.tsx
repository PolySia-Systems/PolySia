import type {CSSProperties} from "react";

/** Local visual aid. Only the displayed address identifies the trading wallet. */
export function WalletMark({address}:{address:string}) {
  const bytes=address.slice(2);
  const index=parseInt(bytes.slice(0,2),16) % 8;
  const cells=[];
  for(let i=0;i<15;i++) {
    if(i!==7 && !(parseInt(bytes[i+2],16) & (1 << (i%4)))) continue;
    const x=i%3, y=Math.floor(i/3);
    cells.push(<rect key={i} x={x+1} y={y+1} width={1} height={1} rx={.16}/>);
    if(x<2) cells.push(<rect key={i+15} x={5-x} y={y+1} width={1} height={1} rx={.16}/>);
  }
  return <span aria-hidden="true" className="wallet-mark" style={{"--wallet-hue":[213,264,165,23,195,299,48,230][index]} as CSSProperties}>
    <svg viewBox="0 0 7 7" fill="currentColor">{cells}</svg>
  </span>;
}
