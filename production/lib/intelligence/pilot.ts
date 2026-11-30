import type { Participant } from './types';
export function normalizePhone(input:string) {
  const value=input.replace(/[\s()-]/g,'');const phone=/^[6-9]\d{9}$/.test(value)?`+91${value}`:value;
  if(!/^\+91[6-9]\d{9}$/.test(phone))throw Error('Enter a valid Indian mobile number with +91 or ten digits.');return phone;
}
export function informationDraft(participant:Participant,market:string) {
  if(participant.consent!=='granted')throw Error('Participant consent has been withdrawn.');
  return participant.language==='hi'
    ? `HarvestSignal शोध: ${market} मंडी की धान कीमतों और खेती के सार्वजनिक आंकड़ों का अध्ययन किया जा रहा है। अभी बिक्री की सलाह उपलब्ध नहीं है। भागीदारी स्वैच्छिक है। जानकारी स्पष्ट है या नहीं, अपने क्षेत्र समन्वयक को बताएं। संदेश बंद करने के लिए STOP या बंद लिखें।`
    : `HarvestSignal research: We are studying paddy prices at ${market} and public farming data. Sale advice is not available yet. Participation is voluntary. Tell your field coordinator whether this information is clear. Reply STOP to opt out.`;
}
