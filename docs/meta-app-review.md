# Meta App Review: the two videos

Meta wants one screen recording for each of two permissions, plus a short description of each.
Both are recorded on the live app (app.amireach.com).

## Before recording

1. **A spare phone number** that can get an SMS or a call, and is **not** in use on the WhatsApp or
   WhatsApp Business phone app. Connecting a number moves it off the phone app.
2. **Publish the latest code** to the live server (it adds the "Send a test message" box and shows
   "Connect WhatsApp" in your own workspace).
3. **Meta dashboard**, in your app:
   - Add the WhatsApp use case.
   - Facebook Login for Business > Settings: switch on the OAuth and JavaScript SDK toggles; add
     `https://app.amireach.com` to Allowed domains and to Valid OAuth redirect URIs.
   - Facebook Login for Business > Configurations: create one with the **WhatsApp Embedded Signup**
     variation. Copy its Configuration ID. (Do not choose v5.)
4. **On the server**, type the three values yourself. Do not paste them into a chat or screenshot them.

       sudo nano /opt/ai-sales-agent/.env

   Fill in `META_APP_ID`, `META_APP_SECRET` (both on App settings > Basic) and `META_ES_CONFIG_ID`.
   Leave `META_WHATSAPP_SENDING` empty. Save, then deploy:

       cd /opt/ai-sales-agent
       sudo bash scripts/vps/deploy.sh

5. **Connect the number:** app.amireach.com > Connected accounts > Connect WhatsApp. Sign in with the
   Facebook account that is an admin of your Meta app (before approval only app admins and developers
   can connect). Set the app language to English for the recordings.

## Video 1: whatsapp_business_messaging

Record the screen with AmiReach on one half and WhatsApp Web (your own WhatsApp, the one receiving)
on the other. On Windows 11, Win+Shift+R records a selected area: leave your chat list out of it.

1. In WhatsApp Web, send "Hi" to the business number. (WhatsApp delivers a plain message only to
   someone who wrote in the last 24 hours.)
2. Start recording.
3. In AmiReach, open Connected accounts. Show the "Connected" line with the business number.
4. Under "Send a test message", type your WhatsApp number with its country code and press
   **Send test message**.
5. Show the same text arriving in WhatsApp Web. Stop recording.

## Video 2: whatsapp_business_management

Meta accepts WhatsApp Manager for this one.

1. Start recording.
2. Open WhatsApp Manager (business.facebook.com/wa/manage), choose the connected account, then
   Message templates > Create template.
3. Category **Marketing**, name `amireach_intro`, language English, body:

       Hello {{1}}, we help companies like {{2}} reach new customers. Would a short call be useful?

   Samples: `{{1}}` = `Sara`, `{{2}}` = `Acme Trading`.
4. Submit, and show the template in the list with its status. Stop recording.

## Descriptions to paste

**whatsapp_business_messaging**

> AmiReach is a sales outreach tool for businesses. A business connects its own WhatsApp Business
> number through Embedded Signup. We use whatsapp_business_messaging to send from that number:
> message templates approved by Meta to the business's contacts, answers to people who write back
> (within the 24-hour window), a test message the account owner sends from the settings page, and a
> confirmation when someone asks to stop. We receive replies and delivery status so they appear in
> the business's inbox, and a stop request ends all further messages to that person. Our terms
> require each business to have a lawful basis, including consent, to message people on WhatsApp.
> The video shows the account owner sending a message from AmiReach and WhatsApp receiving it.

**whatsapp_business_management**

> AmiReach uses whatsapp_business_management only on the WhatsApp Business accounts that businesses
> connect to it through Embedded Signup. We read the account's phone numbers, register the number
> the business chose, subscribe our app to the account's events, create the business's message
> templates and check their approval status. The video shows a message template being created for a
> connected account in WhatsApp Manager.

## After approval, before real customers

Set up the webhook and switch on sending: `docs/saas-architecture.md`, slice 10.5, "Go-live
checklist". Business verification must also be complete.

Sources:
<https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review>,
<https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation>
