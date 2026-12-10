'use client';

import {useEffect,useId,useRef,useState} from 'react';
import type {PointerEvent,ReactNode} from 'react';
import './item-photos.css';

type Photo={id:string,name:string};
type Props<T extends Photo>={
 title?:string;
 photos:T[];
 filtered:boolean;
 busy:boolean;
 save:(label:string,file:File,onError:(message:string)=>void)=>Promise<boolean>;
 controls:(photo:T)=>ReactNode;
};

const photoUrl=(id:string)=>'/api/pm/file?id='+encodeURIComponent(id);

function CameraPreview({onCapture,onClose}:{onCapture:(file:File)=>void;onClose:()=>void}){
 const video=useRef<HTMLVideoElement>(null);
 const [ready,setReady]=useState(false);
 const [capturing,setCapturing]=useState(false);
 const [error,setError]=useState('');

 useEffect(()=>{
  const preview=video.current;
  let active=true;
  let stream:MediaStream|undefined;
  async function start(){
   try{
    stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'}}});
    if(!active){
     stream.getTracks().forEach(track=>track.stop());
     return;
    }
    if(preview)preview.srcObject=stream;
   }catch{
    if(active)setError('Could not open the camera. Check camera access in your browser and Windows settings, or use Choose photo.');
   }
  }
  void start();
  return ()=>{
   active=false;
   stream?.getTracks().forEach(track=>track.stop());
   if(preview)preview.srcObject=null;
  };
 },[]);

 function capture(){
  const preview=video.current;
  if(!preview?.videoWidth||!preview.videoHeight||capturing)return;
  const frame=document.createElement('canvas');
  frame.width=preview.videoWidth;
  frame.height=preview.videoHeight;
  const context=frame.getContext('2d');
  if(!context){
   setError('Could not take the photo. Try again or use Choose photo.');
   return;
  }
  setCapturing(true);
  setError('');
  context.drawImage(preview,0,0);
  frame.toBlob(blob=>{
   if(video.current!==preview)return;
   setCapturing(false);
   if(blob)onCapture(new File([blob],'photo.jpg',{type:'image/jpeg'}));
   else setError('Could not take the photo. Try again or use Choose photo.');
  },'image/jpeg',0.92);
 }

 return <div className="photo-editor">
  {!ready&&!error&&<p role="status">Opening camera…</p>}
  <video ref={video} autoPlay muted playsInline hidden={!ready} aria-label="Camera preview" onPlaying={()=>setReady(true)}/>
  {error&&<p role="alert">{error}</p>}
  <div className="photo-actions">
   <button type="button" onClick={onClose}>Cancel</button>
   <button type="button" className="primary" disabled={!ready||capturing} onClick={capture}>Capture photo</button>
  </div>
 </div>;
}

export default function ItemPhotos<T extends Photo>({title='Photos',photos,filtered,busy,save,controls}:Props<T>){
 const [draft,setDraft]=useState<{source:File|Photo}|null>(null);
 const [label,setLabel]=useState('');
 const [ready,setReady]=useState(false);
 const [error,setError]=useState('');
 const [saving,setSaving]=useState(false);
 const [showCamera,setShowCamera]=useState(false);
 const camera=useRef<HTMLInputElement>(null);
 const gallery=useRef<HTMLInputElement>(null);
 const canvas=useRef<HTMLCanvasElement>(null);
 const original=useRef<HTMLImageElement|null>(null);
 const pointer=useRef<number|null>(null);
 const labelOptions=useId();

 useEffect(()=>{
  if(!draft)return;
  const {source}=draft;
  const localUrl=source instanceof File?URL.createObjectURL(source):null;
  const image=new Image();
  image.onload=()=>{
   const surface=canvas.current;
   const context=surface?.getContext('2d');
   if(!surface||!context)return;
   const scale=Math.min(1,3200/Math.max(image.naturalWidth,image.naturalHeight));
   surface.width=Math.max(1,Math.round(image.naturalWidth*scale));
   surface.height=Math.max(1,Math.round(image.naturalHeight*scale));
   original.current=image;
   resetMarkup();
   setReady(true);
  };
  image.onerror=()=>setError('This browser could not open the image. Try a JPEG, PNG, or WebP photo.');
  image.src=source instanceof File?localUrl!:photoUrl(source.id);
  return ()=>{
   image.onload=null;
   image.onerror=null;
   if(localUrl)URL.revokeObjectURL(localUrl);
   original.current=null;
   pointer.current=null;
  };
 },[draft]);

 function open(source:File|Photo,label:string){
  setShowCamera(false);
  setError('');
  setReady(false);
  setLabel(label);
  setDraft({source});
 }

 function takePhoto(){
  if(/Windows/i.test(navigator.userAgent)){
   setShowCamera(true);
   return;
  }
  camera.current?.click();
 }

 function choose(input:HTMLInputElement){
  const file=input.files?.[0];
  input.value='';
  if(file)open(file,'');
 }

 function resetMarkup(){
  const surface=canvas.current;
  const context=surface?.getContext('2d');
  if(!surface||!context||!original.current)return;
  context.fillStyle='#fff';
  context.fillRect(0,0,surface.width,surface.height);
  context.drawImage(original.current,0,0,surface.width,surface.height);
 }

 function draw(event:PointerEvent<HTMLCanvasElement>,start:boolean){
  const surface=event.currentTarget;
  const context=surface.getContext('2d');
  if(!context||!ready||saving)return;
  if(start){
   if(pointer.current!==null||event.button!==0)return;
   pointer.current=event.pointerId;
   surface.setPointerCapture(event.pointerId);
  }
  if(pointer.current!==event.pointerId)return;
  const bounds=surface.getBoundingClientRect();
  const scale=surface.width/bounds.width;
  const x=(event.clientX-bounds.left)*scale;
  const y=(event.clientY-bounds.top)*surface.height/bounds.height;
  context.strokeStyle='#ef3038';
  context.lineCap='round';
  context.lineJoin='round';
  context.lineWidth=4*scale;
  if(start){
   context.beginPath();
   context.moveTo(x,y);
  }
  context.lineTo(x+(start?0.01:0),y);
  context.stroke();
  context.beginPath();
  context.moveTo(x,y);
 }

 function endStroke(event:PointerEvent<HTMLCanvasElement>){
  if(pointer.current===event.pointerId)pointer.current=null;
 }

 async function savePhoto(){
  const surface=canvas.current;
  const title=label.trim();
  if(!surface||!title||!ready||saving||busy)return;
  setSaving(true);
  setError('');
  try{
   const blob=await new Promise<Blob|null>(resolve=>surface.toBlob(resolve,'image/jpeg',0.92));
   if(!blob)throw Error('Could not prepare the photo. Please try again.');
   if(await save(title,new File([blob],'photo.jpg',{type:'image/jpeg'}),setError))setDraft(null);
  }catch{
   setError('Could not prepare the photo. Please try again.');
  }finally{
   setSaving(false);
  }
 }

 return <section className="project-document-card item-photos">
  <h3>{title}</h3>
  <div className="photo-actions">
   <button type="button" disabled={busy||saving||showCamera} onClick={takePhoto}>Take photo</button>
   <button type="button" disabled={busy||saving} onClick={()=>{setShowCamera(false);gallery.current?.click();}}>Choose photo</button>
  </div>
  <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={event=>choose(event.currentTarget)}/>
  <input ref={gallery} type="file" accept="image/*" hidden onChange={event=>choose(event.currentTarget)}/>
  {showCamera&&<CameraPreview onClose={()=>setShowCamera(false)} onCapture={file=>open(file,'')}/>}
  {draft&&<form className="photo-editor" hidden={showCamera} onSubmit={event=>{event.preventDefault();void savePhoto();}}>
   <label>Photo label<input autoFocus value={label} required maxLength={300} list={labelOptions} placeholder="e.g. Delivered · dent on left side" disabled={saving} onChange={event=>setLabel(event.target.value)}/></label>
   <datalist id={labelOptions}><option value="Delivered"/><option value="Placement"/><option value="Installed"/></datalist>
   {!ready&&!error&&<p role="status">Opening photo…</p>}
   <canvas ref={canvas} hidden={!ready} aria-label="Photo markup canvas" onPointerDown={event=>draw(event,true)} onPointerMove={event=>draw(event,false)} onPointerUp={endStroke} onPointerCancel={endStroke} onLostPointerCapture={endStroke}/>
   {ready&&<p className="hint">Draw on the photo with your finger or mouse.</p>}
   {error&&<p role="alert">{error}</p>}
   <div className="photo-actions">
    <button type="button" disabled={saving} onClick={()=>setDraft(null)}>Cancel</button>
    <button type="button" disabled={!ready||saving} onClick={resetMarkup}>Clear markup</button>
    <button className="primary" disabled={!ready||!label.trim()||busy||saving}>{saving?'Saving…':draft.source instanceof File?'Save photo':'Save marked-up copy'}</button>
   </div>
  </form>}
  <div className="item-photo-gallery">
   {photos.map(photo=><article key={photo.id}>
    <a href={photoUrl(photo.id)} target="_blank" rel="noopener noreferrer"><img src={photoUrl(photo.id)} alt={photo.name} loading="lazy"/></a>
    <strong>{photo.name}</strong>
    <div className="photo-actions">
     <button type="button" disabled={busy||saving} onClick={()=>open(photo,(photo.name.slice(0,286)+' (marked up)'))}>Mark up</button>
     {controls(photo)}
    </div>
   </article>)}
  </div>
  {!photos.length&&<p className="hint">{filtered?'No matching photos.':'No photos added yet.'}</p>}
 </section>;
}
