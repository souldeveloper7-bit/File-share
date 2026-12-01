package com.yashbuild.flashdrop.nearby;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.*;
import android.provider.*;
import android.view.*;
import android.widget.*;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.nearby.Nearby;
import com.google.android.gms.nearby.connection.*;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

public final class MainActivity extends Activity {
    private static final String SERVICE="com.yashbuild.flashdrop.nearby.v1";
    private static final int PICK=101,TREE=102,PERMISSION=103;
    private static final int BG=0xff0b1413,PANEL=0xff14221f,GREEN=0xffb8f66f,TEXT=0xffe7f5eb,MUTED=0xffa0b4ae;
    private final ArrayList<Item> items=new ArrayList<>();
    private final Map<String,String> endpoints=new LinkedHashMap<>();
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private final Handler handler=new Handler(Looper.getMainLooper());
    private LinearLayout root,devices,selection; private TextView status,summary,metrics;
    private ProgressBar progress; private Button send,receive,stop,choose,folder,clear;
    private ConnectionsClient client; private String peer,mode="",pendingPeer,permissionMode;
    private int cursor=0; private volatile int epoch=0; private long started,completedBytes,allBytes; private boolean active,preparing;
    private Payload outgoing,incoming; private ParcelFileDescriptor fd; private long expectedId,expectedSize,receivedSuccessId=Long.MIN_VALUE;
    private String expectedName; private boolean waitingSave,approved,saving; private AlertDialog dialog;
    private volatile boolean destroyed;
    private static final class Item {
        final Uri uri; final String name; final long size; final File temp;
        Item(Uri u,String n,long s,File t){uri=u;name=n;size=s;temp=t;}
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        getWindow().setStatusBarColor(BG);getWindow().setNavigationBarColor(BG);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        client=Nearby.getConnectionsClient(this);build();handleShared(getIntent());
    }
    private int dp(int n){return (int)(n*getResources().getDisplayMetrics().density+.5f);}
    private GradientDrawable bg(int color,int radius){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(radius));return d;}
    private TextView label(String s,int size,int color,boolean bold){TextView v=new TextView(this);v.setText(s);v.setTextSize(size);v.setTextColor(color);if(bold)v.setTypeface(Typeface.DEFAULT,Typeface.BOLD);return v;}
    private LinearLayout column(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
    private void add(LinearLayout parent,View v){LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.setMargins(0,dp(6),0,dp(6));parent.addView(v,p);}
    private Button button(String text,boolean primary,Runnable action){Button b=new Button(this);b.setText(text);b.setAllCaps(false);b.setTextColor(primary?BG:TEXT);b.setBackground(bg(primary?GREEN:PANEL,14));b.setMinHeight(dp(52));b.setOnClickListener(v->action.run());return b;}
    private void build(){
        ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.setBackgroundColor(BG);root=column();root.setPadding(dp(20),dp(28),dp(20),dp(24));scroll.addView(root);setContentView(scroll);
        add(root,label("FLASHDROP / NEARBY",12,GREEN,true));add(root,label("Offline file sharing",32,TEXT,true));
        add(root,label("Nearby devices • No internet needed for local files • Keep both apps open",14,MUTED,false));
        choose=button("Choose files",false,()->pick(false));folder=button("Choose folder",false,()->pick(true));clear=button("Clear selection",false,()->{clearItems();renderSelection();});
        add(root,choose);add(root,folder);summary=label("No files selected",14,MUTED,false);add(root,summary);selection=column();add(root,selection);add(root,clear);
        send=button("Send — find receiver",true,()->begin("send"));receive=button("Receive — become visible",true,()->begin("receive"));add(root,send);add(root,receive);
        devices=column();add(root,devices);status=label("Ready. Turn on Wi-Fi and Bluetooth on both phones.",15,TEXT,false);add(root,status);
        progress=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);progress.setMax(100);add(root,progress);metrics=label("",14,MUTED,false);add(root,metrics);
        stop=button("Cancel / disconnect",false,()->reset("Stopped. You can start another transfer."));add(root,stop);
        add(root,button("Cloud Share — requires internet",false,()->{if(active||preparing){note("Finish or cancel the nearby session first.");return;}try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse("https://flashdrop-pro.vercel.app/")));}catch(Exception e){note("No browser available.");}}));
        add(root,label("Only accept devices whose pairing codes match. Received files are saved to Downloads/FlashDrop; nothing is automatically opened or installed.",13,MUTED,false));
        add(root,label("YASH BUILD",16,GREEN,true));controls();
    }
    private void note(String s){if(!destroyed)status.setText(s);}
    private void controls(){boolean free=!active&&!preparing;choose.setEnabled(free);folder.setEnabled(free);clear.setEnabled(free);send.setEnabled(free&&!items.isEmpty());receive.setEnabled(free);stop.setEnabled(active||preparing);}
    private void renderSelection(){selection.removeAllViews();long n=0;for(Item item:items)n=TransferRules.addSize(n,item.size);
        summary.setText(items.size()+" file(s) · "+format(n));for(int i=0;i<Math.min(items.size(),8);i++)add(selection,label(items.get(i).name+" · "+format(items.get(i).size),13,MUTED,false));if(items.size()>8)add(selection,label("+"+(items.size()-8)+" more",13,MUTED,false));controls();}
    private static String format(long n){return n>=1000000000?String.format(Locale.US,"%.2f GB",n/1e9):String.format(Locale.US,"%.2f MB",n/1e6);}
    private void pick(boolean tree){if(active||preparing)return;Intent i=new Intent(tree?Intent.ACTION_OPEN_DOCUMENT_TREE:Intent.ACTION_OPEN_DOCUMENT);i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);if(!tree){i.addCategory(Intent.CATEGORY_OPENABLE);i.setType("*/*");i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);}try{startActivityForResult(i,tree?TREE:PICK);}catch(Exception e){note("No document picker available.");}}
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);if(result!=RESULT_OK||data==null)return;
        if(request==TREE&&data.getData()!=null){Uri u=data.getData();prepare(new ArrayList<>(),u,null);}
        else if(request==PICK)prepare(uris(data),null,null);}
    private ArrayList<Uri> uris(Intent i){LinkedHashSet<Uri> set=new LinkedHashSet<>();if(i.getData()!=null)set.add(i.getData());ClipData clip=i.getClipData();if(clip!=null)for(int n=0;n<clip.getItemCount();n++){Uri u=clip.getItemAt(n).getUri();if(u!=null)set.add(u);}
        if(Intent.ACTION_SEND.equals(i.getAction())){Uri u=i.getParcelableExtra(Intent.EXTRA_STREAM);if(u!=null)set.add(u);}
        if(Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())){ArrayList<Uri> many=i.getParcelableArrayListExtra(Intent.EXTRA_STREAM);if(many!=null)set.addAll(many);}return new ArrayList<>(set);}
    @Override protected void onNewIntent(Intent i){super.onNewIntent(i);setIntent(i);handleShared(i);}
    private void handleShared(Intent i){if(i==null||(!Intent.ACTION_SEND.equals(i.getAction())&&!Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())))return;if(active||preparing){note("Finish the current session before sharing more files.");return;}
        ArrayList<Uri> list=uris(i);CharSequence text=i.getCharSequenceExtra(Intent.EXTRA_TEXT);prepare(list,null,list.isEmpty()&&text!=null?text.toString():null);}
    private Item inspect(Uri u)throws IOException {
        if(u==null||!"content".equals(u.getScheme()))throw new IOException("Only user-selected content URIs are supported.");
        String name="file";long size=-1;try(Cursor c=getContentResolver().query(u,new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){if(c!=null&&c.moveToFirst()){if(!c.isNull(0))name=c.getString(0);if(!c.isNull(1))size=c.getLong(1);}}
        try(ParcelFileDescriptor d=getContentResolver().openFileDescriptor(u,"r")){if(d==null)throw new IOException("File unavailable");long actual=d.getStatSize();if(actual>=0)size=actual;}
        if(size<0)throw new IOException("Unknown file size. Save the document locally first.");
        return new Item(u,TransferRules.safeName(name),size,null);
    }
    private void walk(Uri tree,String doc,String prefix,ArrayList<Item> list,int depth)throws IOException {
        if(depth>48||list.size()>=2000)throw new IOException("Folder is too complex; select smaller groups.");
        Uri children=DocumentsContract.buildChildDocumentsUriUsingTree(tree,doc);
        String[] fields={DocumentsContract.Document.COLUMN_DOCUMENT_ID,DocumentsContract.Document.COLUMN_DISPLAY_NAME,DocumentsContract.Document.COLUMN_MIME_TYPE};
        try(Cursor c=getContentResolver().query(children,fields,null,null,null)){
            if(c==null)throw new IOException("Cannot read folder");
            while(c.moveToNext()){if(Thread.currentThread().isInterrupted()||destroyed)throw new IOException("Cancelled");String id=c.getString(0),name=TransferRules.safeName(c.getString(1));String full=prefix+name;
                if(DocumentsContract.Document.MIME_TYPE_DIR.equals(c.getString(2)))walk(tree,id,full+"__",list,depth+1);
                else {Item x=inspect(DocumentsContract.buildDocumentUriUsingTree(tree,id));list.add(new Item(x.uri,TransferRules.safeName(full),x.size,null));if(list.size()>2000)throw new IOException("Choose at most 2000 files per batch");}}
        }
    }
    private void prepare(ArrayList<Uri> list,Uri tree,String text){if(active||preparing)return;preparing=true;controls();note("Reading selected files…");int generation=epoch;
        io.execute(()->{ArrayList<Item> next=new ArrayList<>();File tmp=null;try{
            if(list.size()>2000)throw new IOException("Choose at most 2000 files per batch");
            for(Uri u:list)next.add(inspect(u));if(tree!=null)walk(tree,DocumentsContract.getTreeDocumentId(tree),"",next,0);
            if(text!=null&&!text.isEmpty()){byte[] bytes=text.getBytes(StandardCharsets.UTF_8);if(bytes.length>4_000_000)throw new IOException("Save large text as a document first");tmp=File.createTempFile("share-",".txt",getCacheDir());try(FileOutputStream o=new FileOutputStream(tmp)){o.write(bytes);}next.add(new Item(null,"Shared-text.txt",bytes.length,tmp));}
            if(next.isEmpty())throw new IOException("No readable files selected");
            long total=0;for(Item x:next)total=TransferRules.addSize(total,x.size);
            runOnUiThread(()->{if(destroyed||epoch!=generation){for(Item x:next)if(x.temp!=null)x.temp.delete();return;}clearItems();items.addAll(next);preparing=false;renderSelection();note("Files ready. Tap Send.");});
        }catch(Exception ex){if(tmp!=null)tmp.delete();runOnUiThread(()->{if(destroyed||epoch!=generation)return;preparing=false;controls();note("Could not select files: "+ex.getMessage());});}});
    }
    private void clearItems(){for(Item x:items)if(x.temp!=null)x.temp.delete();items.clear();}
    private List<String> permissions(){ArrayList<String> p=new ArrayList<>();if(Build.VERSION.SDK_INT<=31){p.add(Manifest.permission.ACCESS_COARSE_LOCATION);p.add(Manifest.permission.ACCESS_FINE_LOCATION);}if(Build.VERSION.SDK_INT>=31){p.add(Manifest.permission.BLUETOOTH_SCAN);p.add(Manifest.permission.BLUETOOTH_ADVERTISE);p.add(Manifest.permission.BLUETOOTH_CONNECT);}if(Build.VERSION.SDK_INT>=33)p.add(Manifest.permission.NEARBY_WIFI_DEVICES);if(Build.VERSION.SDK_INT<=32)p.add(Manifest.permission.READ_EXTERNAL_STORAGE);return p;}
    private void begin(String type){if(active||preparing)return;if(type.equals("send")&&items.isEmpty())return;
        int available=GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(this);if(available!=ConnectionResult.SUCCESS){note("Compatible Google Play services required. Update it before using Nearby.");return;}
        ArrayList<String> missing=new ArrayList<>();for(String p:permissions())if(checkSelfPermission(p)!=PackageManager.PERMISSION_GRANTED)missing.add(p);if(!missing.isEmpty()){permissionMode=type;requestPermissions(missing.toArray(new String[0]),PERMISSION);return;}
        startNearby(type);
    }
    @Override public void onRequestPermissionsResult(int r,String[] p,int[] g){super.onRequestPermissionsResult(r,p,g);if(r!=PERMISSION)return;String type=permissionMode;permissionMode=null;if(type==null||destroyed)return;for(String x:permissions())if(checkSelfPermission(x)!=PackageManager.PERMISSION_GRANTED){note("Nearby permissions were denied. Enable them in app settings to use offline transfer.");return;}startNearby(type);}
    private String deviceName(){return TransferRules.safeName(Build.MANUFACTURER+" "+Build.MODEL);}
    private void startNearby(String type){reset("");active=true;mode=type;int gen=epoch;controls();progress.setProgress(0);metrics.setText("");
        if(type.equals("receive")){
            note("Visible to nearby FlashDrop senders. Waiting for a request…");
            client.startAdvertising(deviceName(),SERVICE,lifecycle,new AdvertisingOptions.Builder().setStrategy(Strategy.P2P_POINT_TO_POINT).build()).addOnFailureListener(e->{if(epoch==gen)reset("Could not advertise. Enable Wi-Fi, Bluetooth and required permissions.");});
        }else{
            note("Searching for nearby receivers…");
            client.startDiscovery(SERVICE,discovery,new DiscoveryOptions.Builder().setStrategy(Strategy.P2P_POINT_TO_POINT).build()).addOnFailureListener(e->{if(epoch==gen)reset("Discovery failed. Enable Wi-Fi, Bluetooth and required permissions.");});
        }
        handler.postDelayed(()->{if(epoch==gen&&active&&peer==null)reset("Pairing timed out. Start again.");},120000);
    }
    private final EndpointDiscoveryCallback discovery=new EndpointDiscoveryCallback(){
        @Override public void onEndpointFound(String id,DiscoveredEndpointInfo info){if(!active||!"send".equals(mode)||pendingPeer!=null||peer!=null)return;endpoints.put(id,TransferRules.safeName(info.getEndpointName()));renderDevices();}
        @Override public void onEndpointLost(String id){endpoints.remove(id);renderDevices();}
    };
    private void renderDevices(){if(destroyed)return;devices.removeAllViews();if(!active||!"send".equals(mode)||pendingPeer!=null||peer!=null)return;for(Map.Entry<String,String> e:endpoints.entrySet()){String id=e.getKey();add(devices,button("Connect to "+e.getValue(),false,()->request(id)));}}
    private void request(String id){if(!active||peer!=null||pendingPeer!=null||!endpoints.containsKey(id))return;pendingPeer=id;client.stopDiscovery();renderDevices();int gen=epoch;note("Requesting connection…");client.requestConnection(deviceName(),id,lifecycle).addOnFailureListener(e->{if(epoch==gen)reset("Connection request failed. Try again.");});}
    private final ConnectionLifecycleCallback lifecycle=new ConnectionLifecycleCallback(){
        @Override public void onConnectionInitiated(String id,ConnectionInfo info){
            if(!active||peer!=null||(pendingPeer!=null&&!pendingPeer.equals(id))){client.rejectConnection(id);return;}pendingPeer=id;client.stopAdvertising();client.stopDiscovery();renderDevices();int gen=epoch;
            dialog=new AlertDialog.Builder(MainActivity.this).setTitle("Confirm pairing code").setMessage("Device: "+TransferRules.safeName(info.getEndpointName())+"\n\n"+info.getAuthenticationDigits()+"\n\nCompare this code on both phones. Accept only if it matches.").setPositiveButton("Codes match — accept",(d,w)->{if(epoch!=gen)return;approved=true;client.acceptConnection(id,payloads).addOnFailureListener(e->{if(epoch==gen)reset("Connection acceptance failed.");});}).setNegativeButton("Reject",(d,w)->{if(epoch==gen){client.rejectConnection(id);reset("Connection rejected.");}}).setCancelable(false).create();dialog.show();
        }
        @Override public void onConnectionResult(String id,ConnectionResolution r){if(!active||!Objects.equals(pendingPeer,id))return;if(!approved||!r.getStatus().isSuccess()){reset("Connection not established.");return;}peer=id;pendingPeer=null;cursor=0;completedBytes=0;started=SystemClock.elapsedRealtime();allBytes=0;for(Item x:items)allBytes=TransferRules.addSize(allBytes,x.size);note("Secure nearby connection established.");if("send".equals(mode))sendNext();}
        @Override public void onDisconnected(String id){if(active&&(Objects.equals(id,peer)||Objects.equals(id,pendingPeer)))reset("Disconnected. Completed downloads remain in Downloads/FlashDrop.");}
    };
    private void control(String type,long id,String name,long size){try{JSONObject j=new JSONObject();j.put("t",type);j.put("id",Long.toString(id));if(name!=null)j.put("name",name);if(size>=0)j.put("size",size);sendControl(j);}catch(Exception e){reset("Control message failed.");}}
    private void sendControl(JSONObject j){String endpoint=peer;if(endpoint==null)return;int gen=epoch;client.sendPayload(endpoint,Payload.fromBytes(j.toString().getBytes(StandardCharsets.UTF_8))).addOnFailureListener(e->{if(epoch==gen)reset("Connection lost sending control message.");});}
    private void sendNext(){if(!active||peer==null)return;if(cursor>=items.size()){control("done",0,null,-1);note("All "+items.size()+" file(s) saved by receiver.");progress.setProgress(100);metrics.setText(format(completedBytes)+" transferred");waitingSave=false;return;}
        Item item=items.get(cursor);int gen=epoch;try{fd=item.temp!=null?ParcelFileDescriptor.open(item.temp,ParcelFileDescriptor.MODE_READ_ONLY):getContentResolver().openFileDescriptor(item.uri,"r");if(fd==null)throw new IOException("Cannot open file");outgoing=Payload.fromFile(fd);expectedId=outgoing.getId();expectedSize=item.size;expectedName=item.name;waitingSave=false;
            note("Waiting for receiver approval: "+item.name);control("offer",expectedId,item.name,item.size);timeout(gen,expectedId,120000,"Receiver approval timed out.");
        }catch(Exception e){reset("Could not open selected file: "+e.getMessage());}}
    private void timeout(int gen,long id,long delay,String msg){handler.postDelayed(()->{if(active&&epoch==gen&&expectedId==id&&outgoing!=null&&!waitingSave)reset(msg);},delay);}
    private void sendFile(){if(outgoing==null||waitingSave)return;waitingSave=true;int gen=epoch;note("Sending "+expectedName+"…");client.sendPayload(peer,outgoing).addOnFailureListener(e->{if(epoch==gen)reset("File send failed.");});}
    private final PayloadCallback payloads=new PayloadCallback(){
        @Override public void onPayloadReceived(String id,Payload p){if(!active||!Objects.equals(id,peer)){if(p.getType()==Payload.Type.FILE)client.cancelPayload(p.getId());return;}
            if(p.getType()==Payload.Type.BYTES){byte[] data=p.asBytes();if(data==null||data.length>4096){reset("Invalid control message.");return;}try{onControl(new JSONObject(new String(data,StandardCharsets.UTF_8)));}catch(Exception e){reset("Invalid transfer protocol.");}}
            else if(p.getType()==Payload.Type.FILE){if(!"receive".equals(mode)||!approved||!waitingSave||p.getId()!=expectedId||incoming!=null){client.cancelPayload(p.getId());reset("Unexpected file rejected.");return;}incoming=p;if(receivedSuccessId==expectedId)saveIncoming();}
            else {client.cancelPayload(p.getId());reset("Unsupported payload.");}}
        @Override public void onPayloadTransferUpdate(String id,PayloadTransferUpdate u){if(!active||!Objects.equals(id,peer)||u.getPayloadId()!=expectedId||!waitingSave)return;
            long done=u.getBytesTransferred();progress.setProgress(TransferRules.progress(done,expectedSize));metrics.setText(format(done)+" / "+format(expectedSize)+" · "+TransferRules.speed(completedBytes+done,SystemClock.elapsedRealtime()-started));
            if(u.getStatus()==PayloadTransferUpdate.Status.SUCCESS){if("receive".equals(mode)){receivedSuccessId=u.getPayloadId();if(incoming!=null)saveIncoming();}else{closeFd();note("Waiting for receiver to save "+expectedName+"…");}}
            else if(u.getStatus()==PayloadTransferUpdate.Status.FAILURE||u.getStatus()==PayloadTransferUpdate.Status.CANCELED)reset("File transfer interrupted. Start again.");
        }
    };
    private void onControl(JSONObject j)throws Exception{
        String type=j.getString("t");long id=Long.parseLong(j.getString("id"));
        if("offer".equals(type)&&"receive".equals(mode)&&!waitingSave&&!saving){
            String name=TransferRules.safeName(j.getString("name"));long size=j.getLong("size");if(size<0)throw new IOException("Invalid length");
            long available=new StatFs(Environment.getExternalStorageDirectory().getPath()).getAvailableBytes();if(size>available/2){control("reject",id,null,-1);note("Not enough free space to receive and safely save this file.");return;}
            expectedId=id;expectedName=name;expectedSize=size;receivedSuccessId=Long.MIN_VALUE;int gen=epoch;
            if(dialog!=null&&dialog.isShowing())throw new IOException("Concurrent offer");
            dialog=new AlertDialog.Builder(this).setTitle("Receive file?").setMessage(name+"\n"+format(size)+"\nSave to Downloads/FlashDrop?").setPositiveButton("Receive",(d,w)->{if(epoch!=gen)return;waitingSave=true;progress.setProgress(0);note("Receiving "+name+"…");control("ready",id,null,-1);}).setNegativeButton("Decline",(d,w)->{if(epoch==gen){control("reject",id,null,-1);note("File declined.");}}).setCancelable(false).create();dialog.show();
        }else if("ready".equals(type)&&"send".equals(mode)&&outgoing!=null&&id==expectedId){sendFile();}
        else if("reject".equals(type)&&"send".equals(mode)&&id==expectedId){reset("Receiver declined the file.");}
        else if("saved".equals(type)&&"send".equals(mode)&&waitingSave&&id==expectedId){completedBytes=TransferRules.addSize(completedBytes,expectedSize);cursor++;waitingSave=false;closeFd();outgoing=null;sendNext();}
        else if("done".equals(type)&&"receive".equals(mode)&&!waitingSave&&!saving){note("Transfer complete. Files are in Downloads/FlashDrop.");progress.setProgress(100);}
        else throw new IOException("Unexpected transfer state");
    }
    private void saveIncoming(){if(saving||incoming==null||!waitingSave)return;saving=true;final Payload file=incoming;final int gen=epoch;final long id=expectedId,size=expectedSize;final String name=expectedName;note("Saving "+name+"…");
        io.execute(()->{Uri src=null,dst=null;try{
            src=file.asFile().asUri();if(src==null)throw new IOException("Received file URI unavailable");
            ContentValues v=new ContentValues();v.put(MediaStore.Downloads.DISPLAY_NAME,name);v.put(MediaStore.Downloads.MIME_TYPE,"application/octet-stream");v.put(MediaStore.Downloads.RELATIVE_PATH,Environment.DIRECTORY_DOWNLOADS+"/FlashDrop");v.put(MediaStore.Downloads.IS_PENDING,1);
            dst=getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,v);if(dst==null)throw new IOException("Cannot create output");long copied=0;
            try(InputStream in=getContentResolver().openInputStream(src);OutputStream out=getContentResolver().openOutputStream(dst,"w")){
                if(in==null||out==null)throw new IOException("Cannot access received file");byte[] buffer=new byte[256*1024];int n;while((n=in.read(buffer))!=-1){if(destroyed||gen!=epoch)throw new IOException("Cancelled");copied=TransferRules.addSize(copied,n);if(copied>size)throw new IOException("Unexpected file length");out.write(buffer,0,n);}out.flush();}
            if(!TransferRules.complete(size,copied)||destroyed||gen!=epoch)throw new IOException("File incomplete or cancelled");
            ContentValues ready=new ContentValues();ready.put(MediaStore.Downloads.IS_PENDING,0);if(getContentResolver().update(dst,ready,null,null)!=1)throw new IOException("Cannot finalize saved file");
            try{getContentResolver().delete(src,null,null);}catch(Exception ignored){}
            runOnUiThread(()->{if(destroyed||epoch!=gen)return;incoming=null;waitingSave=false;saving=false;completedBytes=TransferRules.addSize(completedBytes,size);note("Saved "+name);progress.setProgress(100);control("saved",id,null,-1);});
        }catch(Exception ex){if(dst!=null)try{getContentResolver().delete(dst,null,null);}catch(Exception ignored){}if(src!=null)try{getContentResolver().delete(src,null,null);}catch(Exception ignored){}runOnUiThread(()->{if(epoch==gen&&!destroyed)reset("Save failed: "+ex.getMessage());});}});
    }
    private void closeFd(){if(fd!=null){try{fd.close();}catch(IOException ignored){}fd=null;}}
    private void reset(String message){epoch++;active=false;preparing=false;approved=false;waitingSave=false;boolean wasSaving=saving;saving=false;if(dialog!=null){dialog.dismiss();dialog=null;}if(client!=null){if(outgoing!=null)client.cancelPayload(outgoing.getId());if(incoming!=null&&!wasSaving){client.cancelPayload(incoming.getId());}client.stopDiscovery();client.stopAdvertising();client.stopAllEndpoints();}
        closeFd();outgoing=null;incoming=null;peer=null;pendingPeer=null;mode="";endpoints.clear();receivedSuccessId=Long.MIN_VALUE;expectedId=0;devices.removeAllViews();progress.setProgress(0);metrics.setText("");controls();if(!message.isEmpty())note(message);}
    @Override protected void onDestroy(){destroyed=true;reset("");handler.removeCallbacksAndMessages(null);io.shutdownNow();clearItems();super.onDestroy();}
}
