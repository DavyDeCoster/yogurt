import type { Store } from './store'
import { isPhoneDraft, phoneDraftReplaced, phoneLanguage } from './companion/phoneImport'
import type { Track } from './capture'
import type { RecordedOptions } from './asr'
import type { TranscriptionState } from '../shared/transcription'

/** One queue for uploaded audio and saved recordings. Stopping never deletes either. */
export function createSavedTranscriptions(d: {
  store: Store; ready: () => boolean; recording: () => boolean
  /** its live transcript is still being finished: reading the saved recording now would race it (#127) */
  live?: (id: string) => boolean
  tracks: (id: string) => Promise<Partial<Record<Track,AsyncIterable<Float32Array>>>>
  transcribe: (id: string, tracks: Partial<Record<Track,AsyncIterable<Float32Array>>>, options: RecordedOptions) => Promise<boolean>
  draft?: (id:string) => void
  changed: (id: string,replaced?:boolean) => void; summarize: (id: string) => void
  /** on battery with Wait for the charger on: what Yogurt starts by itself waits (what the person starts runs) */
  waitForPower?: () => boolean
  /** a recording's transcript is whole (new, or put in place of the old one): whether or not a summary follows */
  transcribed?: (id: string) => void
}) {
  let running: { id:string; abort:AbortController; stopped:boolean } | undefined
  let draining=false, quitting=false
  /** asked to look again while it was busy: the next pass is owed */
  let passOwed=false
  /** started by the person (a click, an imported file, an AI app): never held for the charger */
  const asked=new Set<string>()
  const holds=(id:string)=>!asked.has(id)&&!!d.waitForPower?.()
  const set=(id:string,state:TranscriptionState)=>{if(d.store.meeting(id)){d.store.updateMeeting(id,{transcriptionState:state});d.changed(id)}}
  const stopped=(id:string)=>{if(d.store.meeting(id)?.transcriptionAgain){d.store.cancelTranscriptionReplacement(id);d.draft?.(id);d.changed(id)}else set(id,'stopped')}
  const pump=async()=>{
    if(quitting)return
    if(draining){passOwed=true;return}
    draining=true;passOwed=false
    let ran=false
    try {
      // a waiting label on a meeting whose transcript got done some other way would stay up for good (#127)
      for(const id of d.store.clearFinishedTranscriptionStates())d.changed(id)
      for(const meeting of d.store.untranscribedMeetings()) {
        if(quitting)break
        const id=meeting.id
        const current=d.store.meeting(id)
        if(!current||current.trashedAt!=null||['manual','stopped','error','preparing','done'].includes(current.transcriptionState??''))continue
        if(d.live?.(id))continue
        if(d.recording()){set(id,'waiting-recording');continue}
        if(!d.ready()){set(id,'waiting-model');continue}
        if(holds(id)){if(current.transcriptionState!=='waiting-power')set(id,'waiting-power');continue}
        const job={id,abort:new AbortController(),stopped:false};running=job;ran=true;set(id,'transcribing')
        try {
          const tracks=await d.tracks(id)
          if(!Object.keys(tracks).length)throw new Error('No saved audio')
          const segments=meeting.transcriptionAgain?d.store.transcriptionDraft(id):d.store.segments(id,{hidden:true})
          const fromMs:Partial<Record<Track,number>>={}
          for(const segment of segments)fromMs[segment.track]=Math.max(fromMs[segment.track]??0,segment.endMs)
          // a phone recording is heard in the language the phone said; everything else follows the spoken setting
          const language=phoneLanguage(current)
          const complete=await d.transcribe(id,tracks,{signal:job.abort.signal,fromMs,...(language?{language}:{}),...(meeting.transcriptionAgain?{save:segs=>{d.store.addTranscriptionDraft(id,segs);d.draft?.(id)}}:{})})
          if(!d.store.meeting(id)||d.store.meeting(id)?.trashedAt!=null)continue
          if(job.abort.signal.aborted){if(job.stopped)stopped(id);else set(id,d.recording()?'waiting-recording':holds(id)?'waiting-power':'queued');continue}
          if(!complete)throw new Error('Saved transcription incomplete')
          if(meeting.transcriptionAgain&&!d.store.transcriptionDraft(id).some(line=>!line.hidden&&line.text.trim())){d.store.cancelTranscriptionReplacement(id);d.changed(id);continue}
          if(meeting.transcriptionAgain)d.store.commitTranscriptionDraft(id)
          else d.store.updateMeeting(id,{transcriptionPending:false,transcriptionDeferred:false,transcriptionState:'done'})
          d.store.clearRecordingSpeakers(id)
          d.changed(id,!!meeting.transcriptionAgain)
          d.transcribed?.(id)
          // Replacing a transcript must not overwrite an existing or edited summary.
          // a phone recording's draft notes are rewritten once, by this computer's notes model
          const phoneDraft=isPhoneDraft(d.store.meeting(id))
          if(phoneDraft)phoneDraftReplaced(d.store,id)
          if(!meeting.summaryManual && (phoneDraft||(!meeting.transcriptionAgain && meeting.transcriptionDeferred)||!d.store.notes(id).enhanced?.trim()))d.summarize(id)
        } catch(error) {
          if(d.store.meeting(id)){if(job.stopped)stopped(id);else set(id,!job.abort.signal.aborted?'error':holds(id)?'waiting-power':'queued')}
          if(!job.abort.signal.aborted)console.error('Saved transcription failed',id,error)
        } finally { if(running===job)running=undefined;if(!job.abort.signal.aborted||job.stopped)asked.delete(id) }
      }
    } finally {
      draining=false
      // Another pass only when one was asked for meanwhile (plugged in, a new start: what it was for may wait in any
      // state), or after real work left something queued. Never just because a meeting is queued: one skipped because
      // its live transcript is still finishing would be looked at again in a microtask forever, starving the event loop
      // that live transcript needs to finish.
      const owed=passOwed;passOwed=false
      if(!quitting&&(owed||ran&&!d.recording()&&d.ready()&&d.store.untranscribedMeetings().some(m=>m.transcriptionState==='queued')))queueMicrotask(()=>void pump())
    }
  }
  return {
    /** byPerson: the person asked for it (not a re-read or a phone sync), so the charger is not waited for */
    async start(id:string,again=false,byPerson=false) {
      const meeting=d.store.meeting(id)
      if(!meeting||meeting.trashedAt!=null||meeting.state==='recording'||running?.id===id)return false
      if(byPerson)asked.add(id)
      if(again)d.store.beginTranscriptionReplacement(id)
      d.store.updateMeeting(id,{transcriptionPending:true,transcriptionState:'queued'});d.changed(id);void pump();return true
    },
    /** Transcribe now, on battery: a meeting waiting for the charger goes ahead as it is (a re-read stays a re-read) */
    now(id:string) {
      const meeting=d.store.meeting(id)
      if(!meeting||meeting.trashedAt!=null||meeting.transcriptionState!=='waiting-power')return false
      asked.add(id);d.store.updateMeeting(id,{transcriptionState:'queued'});d.changed(id);void pump();return true
    },
    /** unplugged: work Yogurt started by itself stops where it is and waits; plugged in: it goes on from there */
    powerChanged() {
      if(running&&holds(running.id))running.abort.abort()
      else void pump()
    },
    stop(id:string) {
      const meeting=d.store.meeting(id)
      if(!meeting||!meeting.transcriptionPending||meeting.state==='recording')return
      asked.delete(id)
      if(running?.id===id){running.stopped=true;running.abort.abort();return}
      stopped(id)
    },
    pause(){running?.abort.abort()},
    shutdown(){quitting=true;running?.abort.abort()},
    resume(){quitting=false;void pump()},
    pump,
    owns:(id:string)=>running?.id===id,
  }
}
