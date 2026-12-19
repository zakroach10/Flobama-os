// Build on macOS using the official NDI SDK (not redistributed).
#import <Foundation/Foundation.h>
#import <Vision/Vision.h>
#import <CoreVideo/CoreVideo.h>
#import <CoreImage/CoreImage.h>
#import <ImageIO/ImageIO.h>
#include <Processing.NDI.Lib.h>
#include <algorithm>
#include <cerrno>
#include <poll.h>
#include <signal.h>
#include <sstream>
#include <unistd.h>
#include <chrono>
#include <cmath>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>
using Clock = std::chrono::steady_clock;

struct Runtime {
  Runtime() { if (!NDIlib_initialize()) throw std::runtime_error("NDI initialization failed"); }
  ~Runtime() { NDIlib_destroy(); }
};
struct Finder {
  NDIlib_find_instance_t ptr;
  Finder() {
    NDIlib_find_create_t config{};
    config.show_local_sources = true;
    ptr = NDIlib_find_create_v2(&config);
    if (!ptr) throw std::runtime_error("NDI discovery failed");
  }
  ~Finder() { NDIlib_find_destroy(ptr); }
};
struct Source { std::string name, address; };
static Source discover(const std::string& target) {
  Finder finder;
  auto deadline = Clock::now() + std::chrono::seconds(5);
  while (Clock::now() < deadline) {
    NDIlib_find_wait_for_sources(finder.ptr, 250);
    uint32_t n = 0;
    const auto sources = NDIlib_find_get_current_sources(finder.ptr, &n);
    std::vector<Source> matches;
    for (uint32_t i=0; i<n; i++) if (sources[i].p_ndi_name && target == sources[i].p_ndi_name)
      matches.push_back({sources[i].p_ndi_name, sources[i].p_url_address ? sources[i].p_url_address : ""});
    if (matches.size() > 1) throw std::runtime_error("Ambiguous NDI source name");
    if (matches.size() == 1) return matches[0];
  }
  throw std::runtime_error("Exact NDI camera not found");
}
// Passive discovery for Stage Director. Return exact unambiguous names only.
static void listStageSources() {
  Finder finder;
  const auto until=Clock::now()+std::chrono::seconds(4);
  while(Clock::now()<until) NDIlib_find_wait_for_sources(finder.ptr,150);
  uint32_t n=0;
  const auto found=NDIlib_find_get_current_sources(finder.ptr,&n);
  NSMutableDictionary<NSString*,NSNumber*>* names=[NSMutableDictionary dictionary];
  for(uint32_t i=0;i<n;i++){
    const char* raw=found[i].p_ndi_name;
    if(!raw)continue;
    NSString* name=[NSString stringWithUTF8String:raw];
    if(name.length==0||name.length>200)continue;
    names[name]=@(names[name].intValue+1);
  }
  NSMutableArray* exact=[NSMutableArray array];
  for(NSString* name in names)if(names[name].intValue==1)[exact addObject:name];
  [exact sortUsingSelector:@selector(localizedCaseInsensitiveCompare:)];
  NSData* data=[NSJSONSerialization dataWithJSONObject:@{@"sources":exact} options:0 error:nullptr];
  if(!data)throw std::runtime_error("Unable to list NDI sources");
  std::cout.write(static_cast<const char*>(data.bytes),data.length);
  std::cout<<'\n'<<std::flush;
}
struct Receiver {
  NDIlib_recv_instance_t ptr;
  explicit Receiver(const Source& source) {
    NDIlib_recv_create_v3_t cfg{};
    cfg.source_to_connect_to.p_ndi_name = source.name.c_str();
    cfg.source_to_connect_to.p_url_address = source.address.empty() ? nullptr : source.address.c_str();
    cfg.color_format = NDIlib_recv_color_format_BGRX_BGRA;
    cfg.bandwidth = NDIlib_recv_bandwidth_highest;
    cfg.allow_video_fields = false;
    cfg.p_ndi_recv_name = "FloBama Stage Director";
    ptr = NDIlib_recv_create_v3(&cfg);
    if (!ptr) throw std::runtime_error("NDI receiver failed");
  }
  ~Receiver() { NDIlib_recv_destroy(ptr); }
};

struct Detection {double x,y;};
struct FrameResult {
  int width = 0, height = 0;
  std::string jpeg;
  std::vector<Detection> detections;
};
static void encodePreview(CVPixelBufferRef buffer, FrameResult& result) {
  // Keep wide frames useful without retaining full-resolution video in memory.
  CIImage* image = [CIImage imageWithCVPixelBuffer:buffer];
  CGRect area = image.extent;
  double scale = std::min(1.0, 1000.0 / std::max(area.size.width, area.size.height));
  CIImage* resized = [image imageByApplyingTransform:CGAffineTransformMakeScale(scale, scale)];
  static CIContext* context = [CIContext contextWithOptions:nil];
  CGImageRef cg = [context createCGImage:resized fromRect:resized.extent];
  if (!cg) return;
  NSMutableData* data = [NSMutableData data];
  CGImageDestinationRef writer = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)data, CFSTR("public.jpeg"), 1, nullptr);
  if (writer) {
    CGImageDestinationAddImage(writer, cg, (__bridge CFDictionaryRef)@{(__bridge NSString*)kCGImageDestinationLossyCompressionQuality:@0.68});
    if (CGImageDestinationFinalize(writer) && data.length < 800000) {
      NSString* encoded = [data base64EncodedStringWithOptions:0];
      result.jpeg = encoded.UTF8String ?: "";
      result.width = (int)CGImageGetWidth(cg);
      result.height = (int)CGImageGetHeight(cg);
    }
    CFRelease(writer);
  }
  CGImageRelease(cg);
}

static FrameResult analyze(const NDIlib_video_frame_v2_t& frame) {
  if (frame.xres < 640 || frame.yres < 360 || frame.xres > 7680 || frame.yres > 4320 ||
      !frame.p_data || frame.line_stride_in_bytes < frame.xres*4 ||
      (frame.FourCC != NDIlib_FourCC_video_type_BGRX && frame.FourCC != NDIlib_FourCC_video_type_BGRA))
    throw std::runtime_error("Unexpected or low-resolution NDI frame");
  FrameResult result;
  CVPixelBufferRef buffer = nullptr;
  if (CVPixelBufferCreate(kCFAllocatorDefault,frame.xres,frame.yres,kCVPixelFormatType_32BGRA,nullptr,&buffer) != kCVReturnSuccess || !buffer)
    throw std::runtime_error("Pixel buffer allocation failed");
  CVPixelBufferLockBaseAddress(buffer,0);
  auto dst = static_cast<uint8_t*>(CVPixelBufferGetBaseAddress(buffer));
  auto stride = CVPixelBufferGetBytesPerRow(buffer);
  for (int y=0;y<frame.yres;y++) {
    memcpy(dst + y*stride,frame.p_data + y*frame.line_stride_in_bytes,frame.xres*4);
    if (frame.FourCC == NDIlib_FourCC_video_type_BGRX) for (int x=0;x<frame.xres;x++) dst[y*stride+x*4+3]=255;
  }
  CVPixelBufferUnlockBaseAddress(buffer,0);
  VNDetectHumanRectanglesRequest* request = [[VNDetectHumanRectanglesRequest alloc] init];
  request.upperBodyOnly = YES;
  VNImageRequestHandler* handler = [[VNImageRequestHandler alloc] initWithCVPixelBuffer:buffer options:@{}];
  NSError* error = nil;
  BOOL success = [handler performRequests:@[request] error:&error];
  if (!success || error) { CVPixelBufferRelease(buffer); throw std::runtime_error("Apple Vision person detection failed"); }
  for (VNHumanObservation* person in request.results) {
    const double x=CGRectGetMidX(person.boundingBox);
    const double y=1.0-CGRectGetMidY(person.boundingBox); // Vision origin is bottom-left.
    if (person.confidence < 0.45 || x<0 || x>1 || y<0 || y>1) continue;
    result.detections.push_back({x,y});
  }
  encodePreview(buffer,result);
  CVPixelBufferRelease(buffer);
  return result;
}
static void printFrame(const FrameResult& r, long long time){
  NSMutableArray* dots=[NSMutableArray array];
  for(const auto& p:r.detections)[dots addObject:@{@"x":@(p.x),@"y":@(p.y)}];
  NSDictionary* reply=@{@"capturedAtMs":@(time),@"preview":@{@"jpeg":[NSString stringWithUTF8String:r.jpeg.c_str()],@"width":@(r.width),@"height":@(r.height),@"detections":dots}};
  NSData* json=[NSJSONSerialization dataWithJSONObject:reply options:0 error:nullptr];
  if(!json)throw std::runtime_error("Unable to encode stage frame");
  std::cout.write(static_cast<const char*>(json.bytes),json.length);
  std::cout<<'\n'<<std::flush;
}
static void streamStage(Receiver& recv, int fps) {
  auto nextFrame=Clock::now();
  auto lastVideo=Clock::now();
  const auto interval=std::chrono::milliseconds(1000/fps);
  for (;;) {
    @autoreleasepool {
      NDIlib_video_frame_v2_t frame{};
      auto type=NDIlib_recv_capture_v3(recv.ptr,&frame,nullptr,nullptr,200);
      if (type!=NDIlib_frame_type_video) {
        if (Clock::now()-lastVideo>std::chrono::seconds(5)) throw std::runtime_error("NDI video signal unavailable");
        continue;
      }
      lastVideo=Clock::now();
      try {
        if (Clock::now()>=nextFrame) {
          nextFrame=Clock::now()+interval;
          const long long capturedAtMs=std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
          FrameResult result=analyze(frame);
          if (!result.jpeg.empty()) printFrame(result,capturedAtMs);
        }
      } catch (...) { NDIlib_recv_free_video_v2(recv.ptr,&frame); throw; }
      NDIlib_recv_free_video_v2(recv.ptr,&frame);
    }
  }
}
// Local-only worker. Its authenticated parent supplies bounded velocity samples.
static volatile sig_atomic_t roomQuit = 0;
static void roomSignal(int) { roomQuit = 1; }

static void runRoomPtz(Receiver& recv) {
  signal(SIGTERM, roomSignal);
  signal(SIGINT, roomSignal);
  // Avoid termination on a closed parent stdout pipe before stopping the motor.
  signal(SIGPIPE, SIG_IGN);
  const auto setupDeadline = Clock::now() + std::chrono::seconds(5);
  while (!roomQuit && Clock::now() < setupDeadline && !NDIlib_recv_ptz_is_supported(recv.ptr)) {
    NDIlib_recv_capture_v3(recv.ptr, nullptr, nullptr, nullptr, 100);
  }
  if (roomQuit || !NDIlib_recv_ptz_is_supported(recv.ptr)) throw std::runtime_error("Camera did not announce native NDI PTZ support");
  auto stop = [&recv] {
    bool panTilt = NDIlib_recv_ptz_pan_tilt_speed(recv.ptr, 0.f, 0.f);
    bool zoom = NDIlib_recv_ptz_zoom_speed(recv.ptr, 0.f);
    return panTilt && zoom;
  };
  struct StopOnExit {
    decltype(stop)& fn;
    ~StopOnExit() { fn(); }
  } guard{stop};
  bool moving = false;
  auto deadline = Clock::now();
  std::string line;
  auto process = [&] {
    if (line == "stop") {
      moving = false;
      std::cout << (stop() ? "stopped" : "error") << std::endl;
      return;
    }
    std::istringstream in(line);
    std::string op, extra;
    float pan = 0, tilt = 0, zoom = 0;
    if (!(in >> op >> pan >> tilt >> zoom) || op != "move" || (in >> extra) ||
        !std::isfinite(pan) || !std::isfinite(tilt) || !std::isfinite(zoom) ||
        std::abs(pan) > 1 || std::abs(tilt) > 1 || std::abs(zoom) > 1) {
      stop(); moving = false;
      std::cout << "error" << std::endl;
      return;
    }
    const bool panTilt = NDIlib_recv_ptz_pan_tilt_speed(recv.ptr, pan, tilt);
    const bool zoomed = NDIlib_recv_ptz_zoom_speed(recv.ptr, zoom);
    if (!panTilt || !zoomed) {
      stop(); moving = false;
      std::cout << "error" << std::endl;
      return;
    }
    moving = true;
    deadline = Clock::now() + std::chrono::milliseconds(450);
    std::cout << "moving" << std::endl;
  };
  std::cout << "ready" << std::endl;
  while (!roomQuit && std::cout.good()) {
    if (moving && Clock::now() >= deadline) { stop(); moving = false; }
    pollfd fd{STDIN_FILENO, POLLIN, 0};
    const int result = poll(&fd, 1, 40);
    if (result < 0) { if (errno == EINTR) continue; break; }
    if (result == 0) continue;
    if (fd.revents & (POLLHUP | POLLERR | POLLNVAL)) break;
    if (!(fd.revents & POLLIN)) continue;
    char chunk[128];
    const auto n = read(STDIN_FILENO, chunk, sizeof(chunk));
    if (n <= 0) { if (n < 0 && errno == EINTR) continue; break; }
    for (ssize_t i = 0; i < n; ++i) {
      if (chunk[i] == '\n') {
        process();
        line.clear();
      } else {
        if (line.size() >= 96) throw std::runtime_error("PTZ sample exceeded the allowed size");
        line.push_back(chunk[i]);
      }
    }
  }
}
// A single video-only 16:9 I420 stream over stdout. Frames are never written to disk.
static void runRoomVideo(Receiver& recv) {
  constexpr int W = 1280, H = 720;
  constexpr size_t Luma = W * H, Chroma = Luma / 4;
  std::vector<uint8_t> i420(Luma + Chroma * 2);
  auto next = Clock::now(), last = next;
  while (std::cout.good()) {
    NDIlib_video_frame_v2_t frame{};
    if (NDIlib_recv_capture_v3(recv.ptr, &frame, nullptr, nullptr, 150) != NDIlib_frame_type_video) {
      if (Clock::now() - last > std::chrono::seconds(5)) throw std::runtime_error("No room video frames");
      continue;
    }
    const auto now = Clock::now();
    last = now;
    const bool good = frame.p_data && frame.xres >= 16 && frame.xres <= 7680 &&
      frame.yres >= 16 && frame.yres <= 4320 && frame.line_stride_in_bytes >= frame.xres * 4 &&
      (frame.FourCC == NDIlib_FourCC_video_type_BGRX || frame.FourCC == NDIlib_FourCC_video_type_BGRA);
    if (good && now >= next) {
      next = now + std::chrono::microseconds(32600);
      // Letterbox non-16:9 sources, then sample luma and average 2x2 chroma.
      int ww = W, hh = H;
      if (frame.xres * H > W * frame.yres) hh = ((W * frame.yres / frame.xres) / 2) * 2;
      else ww = ((H * frame.xres / frame.yres) / 2) * 2;
      const int x0 = (W - ww) / 2, y0 = (H - hh) / 2;
      const auto sample = [&](int x,int y,int& b,int& g,int& r) {
        if (x < x0 || x >= x0 + ww || y < y0 || y >= y0 + hh) {
          b = g = r = 0; return;
        }
        const size_t at = static_cast<size_t>((y-y0)*frame.yres/hh)*frame.line_stride_in_bytes +
          static_cast<size_t>((x-x0)*frame.xres/ww)*4;
        b = frame.p_data[at]; g = frame.p_data[at+1]; r = frame.p_data[at+2];
      };
      for(int y=0; y<H; y+=2) for(int x=0; x<W; x+=2) {
        int rr=0,gg=0,bb=0;
        for(int dy=0;dy<2;dy++) for(int dx=0;dx<2;dx++){
          int b,g,r;
          sample(x+dx,y+dy,b,g,r);
          rr+=r;gg+=g;bb+=b;
          i420[(y+dy)*W+x+dx] = static_cast<uint8_t>(std::clamp(((66*r+129*g+25*b+128)>>8)+16,16,235));
        }
        const size_t uv=(y/2)*(W/2)+x/2;
        i420[Luma+uv]=static_cast<uint8_t>(std::clamp(((-38*rr-74*gg+112*bb+512)>>10)+128,16,240));
        i420[Luma+Chroma+uv]=static_cast<uint8_t>(std::clamp(((112*rr-94*gg-18*bb+512)>>10)+128,16,240));
      }
      NDIlib_recv_free_video_v2(recv.ptr,&frame);
      std::cout.write(reinterpret_cast<char*>(i420.data()),i420.size()).flush();
    } else {
      NDIlib_recv_free_video_v2(recv.ptr,&frame);
    }
  }
}
int main(int argc,const char* argv[]){
  @autoreleasepool {
    try{
      if(argc==2&&std::string(argv[1])=="stage-sources"){Runtime runtime;listStageSources();return 0;}
      if(argc==3&&std::string(argv[1])=="stage-preview"){
        Runtime runtime;Receiver receiver(discover(argv[2]));streamStage(receiver,5);return 0;
      }
      if(argc==3&&std::string(argv[1])=="room-video"){
        Runtime runtime;Receiver receiver(discover(argv[2]));runRoomVideo(receiver);return 0;
      }
      if(argc==3&&std::string(argv[1])=="room-ptz"){
        Runtime runtime;Receiver receiver(discover(argv[2]));runRoomPtz(receiver);return 0;
      }
      throw std::runtime_error("Unsupported FloBama camera command");
    }catch(const std::exception& e){std::cerr<<e.what()<<"\n";return 1;}
  }
}
