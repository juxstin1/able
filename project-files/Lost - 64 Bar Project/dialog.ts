import {withLive} from '../../lib/live.js';
await withLive(async live=>{
 console.log({message:await live.application.get('current_dialog_message'),buttons:await live.application.get('current_dialog_button_count'),open:await live.application.get('open_dialog_count')});
 if(process.argv[2])console.log(await live.application.pressCurrentDialogButton(Number(process.argv[2])));
});process.exit(0);
