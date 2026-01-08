document.writeln("<scr" + "ipt type='text/javascript' src='//file.caixin.com/webjs/content/base64.js';></scr" + "ipt>");
document.writeln("<scr" + "ipt type='text/javascript' src='//file.caixin.com/webchannel/all/js/md5.js';></scr" + "ipt>");

function GetCookieValue(_Name){

  var _search = _Name+"=";
  if(document.cookie.length>0) {

		var _offset = document.cookie.indexOf(_search);

    	if(_offset!=-1) {

				_offset += _search.length;

        var _end = document.cookie.indexOf(";",_offset);

        if(_end==-1) _end = document.cookie.length;

           var _cook = document.cookie.substring(_offset,_end);
           //alert(_Name + "," + decodeURIComponent(_cook));
           return _cook.match(/%u/ig)?unescape(_cook):decodeURIComponent(_cook);

       }

       else return '';

   }

}

// 判断是否为登录页，如果有uid或者Nickname跳着到用户中心
if(/login\.html/i.test(window.location.href.split("?")[0]) || /register\.html/i.test(window.location.href.split("?")[0])){
  if(GetCookieValue('SA_USER_UID') || GetCookieValue('SA_USER_NICK_NAME')){
    window.location.href = "https://u.caixin.com/user/userinfo.html";
  }
}

function getDeviceType() {
  if (/MicroMessenge/i.test(navigator.userAgent)) { // 是否微信
    return "6";
  } else{
    if(/Mobile/i.test(navigator.userAgent)){ // 是否移动端 wap
      return "3";
    }else{ // web
      return "5";
    }
  }
}

function getSearch(name) {
    var reg = new RegExp("(^|&)"+ name +"=([^&]*)(&|$)");
    var r = window.location.search.substr(1).match(reg);
    if(r!=null)return  unescape(r[2]); return null;
}

function gothlogin(id,unitNum){
  var URLConfig = "https://gateway.caixin.com/api/ucenter";
  var deviceType = getDeviceType();
  var historyUrl = window.location.href;
  // 判断是否为登录页，如果为登陆页，则从URL中获取返回地址。否则返回地址为当前页
  if(/(login|register)\.html/i.test(window.location.href.split("?")[0])){
    historyUrl = getSearch("url") || "https://u.caixin.com/user/userinfo.html";
  }
  var backHmtlUrl = "https://file.caixin.com/webchannel/pcuser/third-party-login.html?backUrl="
  var backUrl = base64encode(backHmtlUrl + encodeURIComponent(historyUrl));
  var unit = unitNum || 1;
  var url = URLConfig +"/user/v1/thirdparty/login"
  $.ajax({
    url: url,
    type: 'POST',
    data:{
      platformId:id,
      unit:unit,
      deviceType:deviceType,
      backUrl:backUrl,
      "extend":JSON.stringify({"RegisterSource":getSearch('RegisterSource')?getSearch('RegisterSource'):''})
    },
    contentType : "application/json;charset=utf-8",
    dataType: 'jsonp',
    success: function (result) {
      if(result.code == 0){
        window.location.href = result.data;
      }else{
        console.log(result.msg)
      }
    }
  });
}
