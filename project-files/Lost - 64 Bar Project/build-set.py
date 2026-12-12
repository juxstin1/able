"""Package processed section clips as a self-contained, seven-track Ableton arrangement."""
from pathlib import Path
import copy,gzip,json,xml.etree.ElementTree as E
import numpy as np
import soundfile as sf
P=Path(__file__).resolve().parent
score=json.loads((P/'score.json').read_text())
root=E.fromstring(gzip.decompress((P.parents[1]/'Grooves.als').read_bytes()))
song=root.find('LiveSet');container=song.find('Tracks')
template=E.parse(P/'clean-audio-template.xml').getroot()
ct=E.parse(P/'template-track.xml').getroot().find('.//AudioClip')
for t in list(container):
 if t.tag!='ReturnTrack':container.remove(t)
def setv(n,p,v):
 e=n.find(p)
 if e is not None:e.set('Value',str(v))
def unique_ids(n,start):
 for e in n.iter():
  if 'Id' in e.attrib and (e.tag.endswith('Target') or e.tag=='Pointee'):
   e.set('Id',str(start));start+=1
 return start
nextid=max(int(e.get('Id')) for e in root.iter() if e.get('Id','').isdigit())+1000
path='DeviceChain/MainSequencer/Sample/ArrangerAutomation/Events'
colors=[49,18,3,10,26,14,50]
for i,lane in enumerate(score['lanes']):
 t=copy.deepcopy(template);t.set('Id',str(100+i));nextid=unique_ids(t,nextid)
 setv(t,'Name/EffectiveName',lane['name']);setv(t,'Name/UserName',lane['name']);setv(t,'Color',colors[i])
 setv(t,'DeviceChain/Mixer/Volume/Manual',1);setv(t,'DeviceChain/Mixer/SoloSink','false')
 for s in t.findall('DeviceChain/Mixer/Sends/TrackSendHolder/Send/Manual'):s.set('Value','0')
 events=t.find(path);events.clear()
 for j,c in enumerate(lane['clips']):
  clip=copy.deepcopy(ct);p=Path(c['path']);start=(c['bar']-1)*4;duration=c['frames']/score['sample_rate']
  clip.set('Id',str(j));clip.set('Time',str(start))
  section=next(s[2] for s in score['sections'] if s[0]<=c['bar']<=s[1])
  values={'CurrentStart':start,'CurrentEnd':start+c['beats'],'Name':f'{section} | {lane["name"]}','Color':colors[i],'IsWarped':'false','SampleVolume':1,'PitchCoarse':0,'PitchFine':0,'Loop/LoopStart':0,'Loop/LoopEnd':duration,'Loop/StartRelative':0,'Loop/LoopOn':'false','Loop/OutMarker':duration,'Loop/HiddenLoopStart':0,'Loop/HiddenLoopEnd':duration,'SampleRef/FileRef/Path':p.as_posix(),'SampleRef/FileRef/RelativePath':p.relative_to(P).as_posix(),'SampleRef/FileRef/RelativePathType':1,'SampleRef/FileRef/OriginalFileSize':p.stat().st_size,'SampleRef/FileRef/OriginalCrc':0,'SampleRef/DefaultDuration':c['frames'],'SampleRef/DefaultSampleRate':score['sample_rate'],'SampleRef/LastModDate':int(p.stat().st_mtime),'Fades/FadeInLength':0,'Fades/FadeOutLength':0,'Fades/IsDefaultFadeIn':'false','Fades/IsDefaultFadeOut':'false','Fades/ClipFadesAreInitialized':'true','Fade':'false','Disabled':'false','MarkersGenerated':'true','ScaleInformation/Root':10,'ScaleInformation/Name':1}
  for k,v in values.items():setv(clip,k,v)
  clip.find('Envelopes/Envelopes').clear();wm=clip.find('WarpMarkers');wm.clear()
  E.SubElement(wm,'WarpMarker',Id='0',SecTime='0',BeatTime='0')
  E.SubElement(wm,'WarpMarker',Id='1',SecTime=str(duration),BeatTime=str(c['beats']))
  events.append(clip)
 container.insert(i,t)
setv(song,'MainTrack/DeviceChain/Mixer/Tempo/Manual',135)
setv(song,'MainTrack/DeviceChain/Mixer/Volume/Manual',1)
for env in song.findall('MainTrack/AutomationEnvelopes/Envelopes/AutomationEnvelope'):
 if env.find('EnvelopeTarget/PointeeId').get('Value')=='8':
  for e in env.findall('Automation/Events/*'):e.set('Value','135')
setv(song,'ScaleInformation/Root',10);setv(song,'ScaleInformation/Name',1)
setv(song,'Transport/CurrentTime',0);setv(song,'Transport/LoopStart',0);setv(song,'Transport/LoopLength',256);setv(song,'Transport/LoopOn','false');setv(song,'Transport/LoopIsSongStart','true')
setv(song,'NextPointeeId',nextid+100);setv(song,'HighlightedTrackIndex',0);setv(song,'SelectedDocumentViewInMainWindow',0)
setv(song,'AutomationMode','false');setv(song,'SequencerNavigator/BeatTimeHelper/CurrentZoom',2.7)
setv(song,'ViewStateMainWindowClipDetailOpen','false');setv(song,'ViewStateMainWindowDeviceDetailOpen','false')
locs=song.find('Locators/Locators');locs.clear()
for i,(bar,name) in enumerate([(s[0],s[2]) for s in score['sections']]+[(65,'END - 64 BARS')]):
 loc=E.SubElement(locs,'Locator',Id=str(i))
 for k,v in [('LomId',0),('Time',(bar-1)*4),('Name',f'{bar:02d} {name}'),('Annotation',''),('IsSongStart','true' if bar==1 else 'false')]:E.SubElement(loc,k,Value=str(v))
dest=P/'Lost - 64 Bars.als';dest.write_bytes(gzip.compress(E.tostring(root,encoding='utf-8',xml_declaration=True)))
(P/'Ableton Project Info').mkdir(exist_ok=True)
# Reconstruct the delivered set from its actual disk references and compare it with the WAV.
check=E.fromstring(gzip.decompress(dest.read_bytes()));mix=np.zeros((score['frames'],2),dtype='float64');count=0
for track in check.findall('LiveSet/Tracks/AudioTrack'):
 end=-1
 for clip in track.findall(path+'/AudioClip'):
  start=float(clip.find('CurrentStart').get('Value'));stop=float(clip.find('CurrentEnd').get('Value'));assert start>=end;end=stop;assert stop<=256
  f=P/clip.find('SampleRef/FileRef/RelativePath').get('Value');assert f.is_file()
  y,sr=sf.read(f,always_2d=True);assert sr==44100 and np.isfinite(y).all()
  at=round(start*60/135*sr);mix[at:at+len(y)]+=y;count+=1
render,sr=sf.read(P/'Lost - 64 Bars.wav',always_2d=True);delta=float(np.max(abs(render-mix)))
assert delta<1e-6,delta
receipt={'set':str(dest),'tracks':7,'clips':count,'bars':64,'tempo':135,'all_sample_references_exist':True,'all_clips_inside_64_bars':True,'wav_duration_seconds':len(render)/sr,'max_sample_difference_stems_vs_wav':delta,'sample_peak_dbfs':float(20*np.log10(np.max(abs(render)))),'native_live_open_verified':False,'human_listening_accepted':False}
(P/'build-receipt.json').write_text(json.dumps(receipt,indent=2));print(json.dumps(receipt,indent=2))
