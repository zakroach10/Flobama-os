// Build on macOS using the official NDI SDK (not redistributed).
#import <Foundation/Foundation.h>
#import <Vision/Vision.h>
#import <CoreVideo/CoreVideo.h>
#import <CoreImage/CoreImage.h>
#import <ImageIO/ImageIO.h>
#include <Processing.NDI.Lib.h>
#include <algorithm>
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
int main(int argc,const char* argv[]){
  @autoreleasepool {
    try{
      if(argc==2&&std::string(argv[1])=="stage-sources"){Runtime runtime;listStageSources();return 0;}
      if(argc==3&&std::string(argv[1])=="stage-preview"){
        Runtime runtime;Receiver receiver(discover(argv[2]));streamStage(receiver,5);return 0;
      }
      throw std::runtime_error("Unsupported Stage Director command");
    }catch(const std::exception& e){std::cerr<<e.what()<<"\n";return 1;}
  }
}
