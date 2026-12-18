#import "SyphonPreview.h"
#import <CoreImage/CoreImage.h>
#import <Metal/Metal.h>
#import <ImageIO/ImageIO.h>

// The Metal Syphon framework is an optional, administrator-provisioned local
// dependency. Never load a binary from an editable path or download at runtime.
@protocol FloSyphonDirectory <NSObject>
+ (instancetype)sharedDirectory;
- (NSArray<NSDictionary<NSString *, id> *> *)servers;
@end

@protocol FloSyphonClient <NSObject>
- (instancetype)initWithServerDescription:(NSDictionary *)description
    device:(id<MTLDevice>)device options:(NSDictionary *)options newFrameHandler:(void (^)(id))handler;
- (BOOL)isValid;
- (BOOL)hasNewFrame;
- (id<MTLTexture>)newFrameImage;
- (void)stop;
@end

static NSString *const UUIDKey = @"SyphonServerDescriptionUUIDKey";
static NSString *const NameKey = @"SyphonServerDescriptionNameKey";
static NSString *const AppKey  = @"SyphonServerDescriptionAppNameKey";
static NSBundle *framework;
static id<MTLDevice> device;
static id<FloSyphonClient> client;
static CIContext *context;
static NSString *label;
static BOOL attempted;

static NSString *SafeText(id value) {
    if (![value isKindOfClass:NSString.class]) return @"";
    return [value length] > 120 ? [value substringToIndex:120] : value;
}

static BOOL Ready(void) {
    if (!attempted) {
        attempted = YES;
        framework = [NSBundle bundleWithPath:@"/Library/Frameworks/Syphon.framework"];
        if (framework && [framework load]) {
            if (NSClassFromString(@"SyphonMetalClient") && NSClassFromString(@"SyphonServerDirectory")) {
                device = MTLCreateSystemDefaultDevice();
            }
        }
    }
    return device != nil;
}

static NSArray<NSDictionary<NSString *, id> *> *Directory(void) {
    if (!Ready()) return @[];
    Class<FloSyphonDirectory> cls = (Class<FloSyphonDirectory>)NSClassFromString(@"SyphonServerDirectory");
    return [[cls sharedDirectory] servers] ?: @[];
}

NSDictionary<NSString *, id> *FloSyphonStatus(void) {
    if (!Ready()) return @{@"state":@"unavailable", @"publishers":@[]};
    NSMutableArray *results = [NSMutableArray array];
    for (NSDictionary *desc in Directory()) {
        NSString *uid = SafeText(desc[UUIDKey]);
        if (!uid.length || ![uid isEqual:desc[UUIDKey]]) continue;
        NSString *name = SafeText(desc[NameKey]), *app = SafeText(desc[AppKey]);
        [results addObject:@{@"id":uid, @"name":name.length ? name : @"Unnamed output", @"app":app}];
        if (results.count >= 32) break;
    }
    return @{@"state":results.count ? @"available" : @"no-publisher", @"publishers":results};
}

void FloSyphonStop(void) {
    [client stop];
    client = nil;
    label = nil;
    context = nil;
}

NSDictionary<NSString *, id> *FloSyphonSelect(NSString *publisherID) {
    FloSyphonStop();
    if (publisherID.length == 0 || publisherID.length > 120) return @{@"state":@"no-publisher"};
    for (NSDictionary *desc in Directory()) {
        if (![desc[UUIDKey] isEqual:publisherID]) continue;
        Class cls = NSClassFromString(@"SyphonMetalClient");
        id<FloSyphonClient> allocated = (id<FloSyphonClient>)[cls alloc];
        client = [allocated initWithServerDescription:desc device:device options:nil newFrameHandler:nil];
        if (![client isValid]) { FloSyphonStop(); return @{@"state":@"disconnected"}; }
        NSString *name = SafeText(desc[NameKey]), *app = SafeText(desc[AppKey]);
        label = app.length ? [NSString stringWithFormat:@"%@ / %@",app,name] : name;
        context = [CIContext contextWithMTLDevice:device];
        return @{@"state":@"waiting",@"label":label};
    }
    return @{@"state":@"no-publisher"};
}

NSDictionary<NSString *, id> *FloSyphonFrame(void) {
    if (![client isValid]) { FloSyphonStop(); return @{@"state":@"disconnected"}; }
    if (![client hasNewFrame]) return @{@"state":@"waiting"};
    id<MTLTexture> texture = [client newFrameImage];
    if (!texture || !texture.width || !texture.height || texture.width > 8192 || texture.height > 8192)
        return @{@"state":@"waiting"};
    CIImage *image = [[CIImage alloc] initWithMTLTexture:texture options:nil];
    if (!image) return @{@"state":@"waiting"};
    CGFloat scale = MIN(1.0, MIN(640.0 / texture.width, 360.0 / texture.height));
    image = [image imageByApplyingTransform:CGAffineTransformMakeScale(scale,scale)];
    CGColorSpaceRef colors = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    if (!colors) return @{@"state":@"waiting"};
    NSData *data = [context JPEGRepresentationOfImage:image colorSpace:colors
        options:@{(__bridge NSString *)kCGImageDestinationLossyCompressionQuality:@0.72}];
    CGColorSpaceRelease(colors);
    if (!data.length || data.length > 300000) return @{@"state":@"waiting"};
    return @{@"state":@"frame", @"label":label ?: @"Syphon output", @"jpeg":[data base64EncodedStringWithOptions:0]};
}
