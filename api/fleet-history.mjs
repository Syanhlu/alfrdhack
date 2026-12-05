import { verifiedHistory } from '../carrier/history.mjs';
import { piOrigin } from '../lib/pi-origin.mjs';
import { getReceipt, piJourneyId } from '../lib/payments.mjs';
import { chainProof } from '../lib/chain-proof.mjs';

async function hasJourneyAccess() {
  try {
    const receipt=await getReceipt(piJourneyId);
    return receipt.status==='confirmed' && (await chainProof(receipt.signature,piJourneyId)).status==='finalized';
  } catch {return false;}
}
export default async function fleetHistory(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({message:'Use GET to open the fleet report.'});}
  if(Object.keys(req.query||{}).length) return res.status(400).json({message:'Unexpected report parameters.'});
  try {
    const token=process.env.STRAWBERRY_TOKEN;
    if(!token || token.length<32) throw Error();
    const [response,paid]=await Promise.all([fetch(piOrigin()+'/v1/fleet/history',{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(12000)}),hasJourneyAccess()]);
    if(!response.ok) throw Error();
    const history=verifiedHistory(await response.json(),process.env.STRAWBERRY_PUBLIC_KEY);
    return res.status(200).json({...history,verified:true,restrictedTrips:paid?[]:['TRK-072'],
      trucks:paid?history.trucks:history.trucks.filter(t=>t.tripId!=='TRK-072')});
  } catch {return res.status(503).json({message:'The Pi history could not be verified. Try the report again.'});}
}
