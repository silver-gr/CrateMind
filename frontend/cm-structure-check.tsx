import React from "react";
import {createRoot} from "react-dom/client";
import {BrowserRouter} from "react-router-dom";
import "@fontsource-variable/ibm-plex-sans";
import "@fontsource-variable/jetbrains-mono";
import "./src/index.css";
import {TooltipProvider} from "./src/components/ui/tooltip";
import {StructureMap} from "./src/components/StructureMap";
import {CueRulesSettings} from "./src/components/CueRulesSettings";
import {CuePads} from "./src/components/CuePads";
import {DeckFacts} from "./src/components/DeckFacts";
import {api} from "./src/lib/api";
import {setPref,usePref} from "./src/lib/prefs";
import {partCueSuggestions} from "./src/lib/partCues";
import {phraseBlocks} from "./src/lib/phraseBlocks";
setPref("cueSuggestMode","parts");
let time=0;
const grid={kind:"straight",anchor:0, period:.4, estimated:false,overridden:false,source:"cratemind"};
const sections=[[16,false],[8,true,"buildup"],[48,true,"drop"],[16,false,"breakdown"],[8,true,"buildup"],[32,true,"drop"],[8,false],[32,true,"drop"],[16,false]].map(([bars,bass,role],i)=>{const s={start_s:time,beats:bars*4,bass,role,kind:role==="buildup"?role:"",level:bass?.88:.38,changes:i===2?[{start_s:time+25.6,offset_beats:64,kind:"high_up",role:"groove"}]:[]};time+=bars*1.6;return s});
const structure={track_id:1,version:5,quality:.94,sections,anchors:[],phrases:[]};
api.getTrackStructure=async()=>structure;
const pb=phraseBlocks(structure,grid,time);
function Check(){
const [count]=usePref("cuePartCount");
const ghosts=partCueSuggestions(pb,Array(8).fill(null),[],Number(count))
return <div style={{margin:'auto',maxWidth:820,padding:'20px 24px',display:'flex',flexDirection:'column',gap:'18px'}}>
<div className="@container/facts px-2">
<DeckFacts deck="A" track={{id:1,title:"Night Lines",file_name:"Night Lines",key_text:"8A"}} time={46.7} duration={time} tempo={150} pitch="0.0%" grid={grid} loop={{beats:4,on:false}} keyFormat="camelot"><div style={{height:4}}/></DeckFacts></div>
<StructureMap duration={time} sections={sections} tips phrases={[]} anchors={[]} className="h-24"/>
<div style={{display:"flex",height:128,justifyContent:"center"}}><CuePads deck="A" trackId={1} compact state={{cues:[],loaded:true,pendingCueIds:new Set(), pendingKinds:new Set()}} slots={Array(8).fill(null)} ghosts={ghosts} canCapture canSeek/></div>
<div className="divide-y divide-cm-border rounded-lg border border-cm-border bg-cm-panel"><CueRulesSettings/></div>
</div>}
createRoot(document.getElementById("test")!).render(<BrowserRouter><TooltipProvider><Check/></TooltipProvider></BrowserRouter>)
